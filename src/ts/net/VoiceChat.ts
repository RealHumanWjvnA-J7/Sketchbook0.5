import firebase from 'firebase/app';
import 'firebase/database';

import { NetworkManager } from './NetworkManager';

interface VoicePeer
{
	pc: RTCPeerConnection;
	gain: GainNode;
	audio: HTMLAudioElement;
	remoteStream: MediaStream;
}

/**
 * Mesh WebRTC voice chat. Firebase Realtime Database carries SDP/ICE signaling
 * and each client's position. Proximity mode attenuates each peer's gain by
 * world distance; full-range mode uses a constant gain.
 */
export class VoiceChat
{
	public network: NetworkManager;
	public running: boolean = false;
	public micReady: boolean = false;
	public mode: 'proximity' | 'full' = 'proximity';
	public pushToTalk: boolean = false;
	public talking: boolean = false;

	private localStream: MediaStream = null;
	private audioContext: AudioContext = null;
	private peers: { [uid: string]: VoicePeer } = {};
	private listeners: firebase.database.Reference[] = [];
	private positionListener: firebase.database.Reference = null;
	private positionTimer: number = null;
	private remotePositions: { [uid: string]: number[] } = {};
	private uid: string = '';
	private lobby: string = '';

	constructor(network: NetworkManager)
	{
		this.network = network;
	}

	public start(): Promise<void>
	{
		if (this.running) return Promise.resolve();
		if (!this.network.enabled || !this.network.user || !this.network.lobby) return Promise.resolve();

		this.uid = this.network.uid;
		this.lobby = this.network.lobby;

		if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
		{
			this.network.notice('Voice chat only works on a secure (https) page.');
			return Promise.resolve();
		}

		return navigator.mediaDevices.getUserMedia({ audio: true, video: false }).then((stream) => {
			this.localStream = stream;
			this.audioContext = new AudioContext();
			this.running = true;
			this.micReady = true;
			this.pushToTalk = this.network.world.params.Push_To_Talk === true;
			this.applyMicState();

			this.listenSignals();
			this.listenMembers();
			this.positionTimer = window.setInterval(() => { this.publishPosition(); this.updateGains(); }, 250);
			this.publishPosition();
			this.network.notice('Voice chat on: ' + (this.mode === 'full' ? 'you hear everyone.' : 'you hear players nearby.'));
		}).catch((error) => {
			console.warn('Voice chat unavailable', error);
			this.network.notice('No microphone access, so voice chat is off.');
		});
	}

	public stop(): void
	{
		if (!this.running) return;

		if (this.positionTimer !== null) { window.clearInterval(this.positionTimer); this.positionTimer = null; }

		for (const listener of this.listeners) listener.off();
		this.listeners = [];
		if (this.positionListener !== null) { this.positionListener.off(); this.positionListener = null; }

		for (const uid in this.peers)
		{
			const peer = this.peers[uid];
			if (peer.pc !== null) peer.pc.close();
			if (peer.audio !== null) { peer.audio.pause(); peer.audio.srcObject = null; }
		}
		this.peers = {};

		if (this.localStream !== null)
		{
			this.localStream.getTracks().forEach((track) => track.stop());
			this.localStream = null;
		}
		if (this.audioContext !== null)
		{
			this.audioContext.close().catch(() => { /* ignore */ });
			this.audioContext = null;
		}

		if (this.network.enabled && this.uid)
		{
			this.network.getDatabase().ref('voice/' + this.lobby + '/' + this.uid).remove();
		}

		this.running = false;
		this.micReady = false;
		this.talking = false;
		this.uid = '';
		this.lobby = '';
		this.remotePositions = {};
	}

	public setMode(mode: 'proximity' | 'full'): void
	{
		this.mode = mode;
		this.updateGains();
	}

	private voiceRef(uid: string): firebase.database.Reference
	{
		return this.network.getDatabase().ref('voice/' + this.lobby + '/' + uid);
	}

	private listenSignals(): void
	{
		const offerRef = this.voiceRef(this.uid + '/offers');
		const answerRef = this.voiceRef(this.uid + '/answers');
		const candidatesRef = this.voiceRef(this.uid + '/candidates');

		offerRef.on('child_added', (snap) => {
			const signal = snap.val();
			if (!signal || signal.to !== this.uid) return;
			this.answerPeer(signal.from, signal.sdp).catch((e) => console.warn('Voice answer failed', e));
		});
		answerRef.on('child_added', (snap) => {
			const signal = snap.val();
			if (!signal || signal.to !== this.uid) return;
			const peer = this.peers[signal.from];
			if (peer === undefined) return;
			peer.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp)).catch((e) => console.warn('Voice remote answer failed', e));
		});
		candidatesRef.on('child_added', (snap) => {
			const signal = snap.val();
			if (!signal || signal.to !== this.uid) return;
			const peer = this.peers[signal.from];
			if (peer === undefined) return;
			peer.pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => { /* ignore */ });
		});

		this.listeners.push(offerRef, answerRef, candidatesRef);

		this.positionListener = this.network.getDatabase().ref('voice/' + this.lobby);
		this.positionListener.on('child_changed', (snap) => {
			const data = snap.val();
			if (data !== null && data.position) this.remotePositions[snap.key] = data.position;
			this.updateGains();
		});
	}

	private listenMembers(): void
	{
		const membersRef = this.network.getDatabase().ref('lobbies/' + this.lobby + '/members');
		membersRef.on('child_added', (snap) => {
			const uid = snap.key;
			if (uid === this.uid) return;
			// Deterministic offerer: lower uid calls the other.
			if (this.uid < uid) this.offerPeer(uid).catch((e) => console.warn('Voice offer failed', e));
		});
		membersRef.on('child_removed', (snap) => {
			const uid = snap.key;
			const peer = this.peers[uid];
			if (peer !== undefined)
			{
				peer.pc.close();
				if (peer.audio !== null) { peer.audio.pause(); peer.audio.srcObject = null; }
				delete this.peers[uid];
			}
			delete this.remotePositions[uid];
		});
		this.listeners.push(membersRef);
	}

	private createPeer(uid: string): VoicePeer
	{
		if (this.peers[uid] !== undefined) return this.peers[uid];

		const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
		const audio = document.createElement('audio');
		audio.autoplay = true;
		audio.style.display = 'none';
		document.body.appendChild(audio);

		const source = this.audioContext.createMediaStreamSource(new MediaStream());
		const gain = this.audioContext.createGain();
		gain.gain.value = 0;
		source.connect(gain);
		gain.connect(this.audioContext.destination);

		const peer: VoicePeer = { pc, gain, audio, remoteStream: new MediaStream() };
		this.peers[uid] = peer;

		if (this.localStream !== null)
		{
			this.localStream.getTracks().forEach((track) => pc.addTrack(track, this.localStream));
		}

		pc.onicecandidate = (event) => {
			if (event.candidate === null) return;
			this.voiceRef(this.uid + '/candidates').push({ to: uid, from: this.uid, candidate: event.candidate.toJSON() });
		};

		pc.ontrack = (event) => {
			event.streams[0].getTracks().forEach((track) => peer.remoteStream.addTrack(track));
			audio.srcObject = peer.remoteStream;
			audio.play().catch(() => { /* user gesture required */ });
			// Reconnect gain graph to actual remote stream
			const actualSource = this.audioContext.createMediaStreamSource(peer.remoteStream);
			actualSource.connect(gain);
		};

		return peer;
	}

	private async offerPeer(uid: string): Promise<void>
	{
		const peer = this.createPeer(uid);
		const offer = await peer.pc.createOffer();
		await peer.pc.setLocalDescription(offer);
		this.voiceRef(this.uid + '/offers').push({ to: uid, from: this.uid, sdp: offer });
	}

	private async answerPeer(uid: string, sdp: RTCSessionDescriptionInit): Promise<void>
	{
		const peer = this.createPeer(uid);
		await peer.pc.setRemoteDescription(new RTCSessionDescription(sdp));
		const answer = await peer.pc.createAnswer();
		await peer.pc.setLocalDescription(answer);
		this.voiceRef(this.uid + '/answers').push({ to: uid, from: this.uid, sdp: answer });
	}

	private publishPosition(): void
	{
		if (!this.running || !this.uid) return;
		this.voiceRef(this.uid).update({ uid: this.uid, position: this.network.world.camera.position.toArray() });
	}

	public setPushToTalk(enabled: boolean): void
	{
		this.pushToTalk = enabled;
		this.applyMicState();
	}

	public startTalking(): void
	{
		this.talking = true;
		this.applyMicState();
		document.getElementById('push-to-talk')?.classList.add('active');
	}

	public stopTalking(): void
	{
		this.talking = false;
		this.applyMicState();
		document.getElementById('push-to-talk')?.classList.remove('active');
	}

	private applyMicState(): void
	{
		if (this.localStream === null) return;
		const micEnabled = !this.pushToTalk || this.talking;
		this.localStream.getAudioTracks().forEach((track) => { track.enabled = micEnabled; });
	}

	private updateGains(): void
	{
		if (!this.running || this.audioContext === null) return;

		const volume = this.volume();
		const radius = this.radius();
		const listener = this.network.world.camera.position;

		for (const uid in this.peers)
		{
			const peer = this.peers[uid];
			let gainValue = volume;

			if (this.mode === 'proximity')
			{
				const pos = this.remotePositions[uid];
				if (pos !== undefined)
				{
					const dx = pos[0] - listener.x;
					const dy = pos[1] - listener.y;
					const dz = pos[2] - listener.z;
					const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
					const attenuation = 1 - Math.min(1, distance / Math.max(1, radius));
					gainValue = volume * attenuation * attenuation;
				}
				else gainValue = 0;
			}

			peer.gain.gain.setTargetAtTime(gainValue, this.audioContext.currentTime, 0.08);
		}
	}

	private volume(): number
	{
		const params = this.network.world.params;
		return typeof params.Voice_Volume === 'number' ? params.Voice_Volume : 0.8;
	}

	private radius(): number
	{
		const params = this.network.world.params;
		return typeof params.Voice_Proximity_Radius === 'number' ? params.Voice_Proximity_Radius : 35;
	}
}
