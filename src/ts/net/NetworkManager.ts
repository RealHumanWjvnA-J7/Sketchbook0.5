import firebase from 'firebase/app';
import 'firebase/database';
import * as THREE from 'three';

import { World } from '../world/World';
import { firebaseConfig, firebaseConfigured } from './firebaseConfig';
import { VoiceChat } from './VoiceChat';
import { ChatMessage, ChatChannel } from './types';

export const LOBBY_NAMES: string[] = [];
for (let i = 1; i <= 10; i++) LOBBY_NAMES.push('Lobby' + i);

export const MULTIPLAYER_SCENARIOS: string[] = [
	'stunt_2',	// Loop Ramp
	'stunt_1',	// Mega Ramp
	'default',	// Free Roam (Default)
	'default001'	// Free Roam (Aviation)
];

const GUEST_STORAGE_KEY = 'sketchbook.guest';

interface GuestIdentity
{
	uid: string;
	username: string;
}

export interface AdminUserRow
{
	uid: string;
	username: string;
	online: boolean;
	lobby: string;
	banned: boolean;
}

export interface ModerationCommand
{
	type: 'kick' | 'ban';
	uid: string;
	by: string;
	at: number;
}

/**
 * Guest multiplayer. No passwords, no Firebase Auth.
 * Identity is a username + a locally generated uid, written to RTDB.
 */
export class NetworkManager
{
	public world: World;
	public enabled: boolean = false;
	public user: any = null;
	public username: string = '';
	public uid: string = '';
	public isAdmin: boolean = false;
	public lobby: string = null;
	public inMultiplayer: boolean = false;
	public voice: VoiceChat;

	public onAuthChanged: Array<() => void> = [];
	public onLobbiesChanged: Array<(counts: { [lobby: string]: number }) => void> = [];
	public onChatMessage: Array<(message: ChatMessage) => void> = [];
	public onAdminData: Array<(users: AdminUserRow[]) => void> = [];
	public onNotice: Array<(message: string) => void> = [];

	private app: firebase.app.App = null;
	private db: firebase.database.Database = null;
	private presenceRef: firebase.database.Reference = null;
	private lobbyMemberRef: firebase.database.Reference = null;
	private playerRef: firebase.database.Reference = null;
	private playersRef: firebase.database.Reference = null;
	private vehicleRef: firebase.database.Reference = null;
	private vehiclesRef: firebase.database.Reference = null;
	private moderationListener: firebase.database.Reference = null;
	private lobbyCounts: { [lobby: string]: number } = {};
	private originalLaunchScenario: (scenarioID: string, loadingManager?: any) => void;
	private remotePlayers: { [uid: string]: THREE.Object3D } = {};
	private remoteVehicles: { [key: string]: THREE.Object3D } = {};
	private playerSyncTimer: number = null;

	constructor(world: World)
	{
		this.world = world;
		this.voice = new VoiceChat(this);

		for (const lobby of LOBBY_NAMES) this.lobbyCounts[lobby] = 0;

		this.loadGuest();

		if (!firebaseConfigured())
		{
			this.notice('Firebase web config is missing in this build.');
			this.installScenarioRestriction();
			return;
		}

		try
		{
			this.app = firebase.apps.length > 0 ? firebase.app() : firebase.initializeApp(firebaseConfig);
			this.db = this.app.database();
			this.enabled = true;
		}
		catch (error)
		{
			console.error('Firebase init failed', error);
			this.notice('Firebase failed to initialize. Singleplayer still works.');
			this.installScenarioRestriction();
			return;
		}

		if (this.isSignedIn()) this.applyIdentity();
		this.listenLobbies();
		this.installScenarioRestriction();
	}

	// ------------------------------------------------------------------
	// Guest identity
	// ------------------------------------------------------------------

	public setUserName(name: string): Promise<void>
	{
		const clean = name.trim();
		if (!this.validateUserName(clean)) return Promise.reject(new Error('User Name must be 3–24 characters: letters, numbers, _, . or -'));

		this.username = clean;
		this.isAdmin = clean.toLowerCase() === 'realhumanname';
		this.user = { uid: this.uid, displayName: clean };
		this.saveGuest();
		if (this.enabled && this.isSignedIn()) this.applyIdentity();
		this.emitAuth();
		return Promise.resolve();
	}

	public signUp(name: string, password?: string): Promise<void> { void password; return this.setUserName(name); }
	public logIn(name: string, password?: string): Promise<void> { void password; return this.setUserName(name); }

	public logOut(): Promise<void>
	{
		this.leaveLobby();
		this.username = '';
		this.uid = '';
		this.user = null;
		this.isAdmin = false;

		try { window.localStorage.removeItem(GUEST_STORAGE_KEY); }
		catch (e) { /* ignore */ }

		this.emitAuth();
		return Promise.resolve();
	}

	public isSignedIn(): boolean { return this.uid.length > 0 && this.username.length > 0; }

	private loadGuest(): void
	{
		let stored: GuestIdentity = null;
		try
		{
			const raw = window.localStorage.getItem(GUEST_STORAGE_KEY);
			if (raw) stored = JSON.parse(raw);
		}
		catch (e) { /* ignore */ }

		if (stored !== null && stored !== undefined && typeof stored.uid === 'string' && typeof stored.username === 'string')
		{
			this.uid = stored.uid;
			this.username = stored.username;
		}
		else
		{
			this.uid = this.createUid();
			this.username = 'Player' + String(Math.floor(Math.random() * 9000) + 1000);
			this.saveGuest();
		}

		this.isAdmin = this.username.toLowerCase() === 'realhumanname';
		this.user = { uid: this.uid, displayName: this.username };
	}

	private saveGuest(): void
	{
		try { window.localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify({ uid: this.uid, username: this.username })); }
		catch (e) { /* ignore */ }
	}

	private createUid(): string
	{
		return 'g_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
	}

	private validateUserName(name: string): boolean
	{
		return /^[A-Za-z0-9_.-]{3,24}$/.test(name);
	}

	private applyIdentity(): void
	{
		if (!this.enabled || !this.isSignedIn()) return;

		if (this.presenceRef !== null)
		{
			this.presenceRef.onDisconnect().cancel();
			this.presenceRef.remove();
		}
		this.presenceRef = this.db.ref('presence/' + this.uid);
		this.presenceRef.onDisconnect().remove();
		this.presenceRef.set({
			uid: this.uid,
			username: this.username,
			lobby: this.lobby || '',
			online: true,
			lastSeen: firebase.database.ServerValue.TIMESTAMP,
		});

		if (this.moderationListener !== null) this.moderationListener.off();
		this.moderationListener = this.db.ref('moderation/' + this.uid);
		this.moderationListener.on('value', (snap) => {
			const command = snap.val() as ModerationCommand;
			if (command === null) return;
			this.notice((command.type === 'ban' ? 'Banned' : 'Kicked') + ' by ' + command.by);
			this.leaveLobby();
			this.db.ref('moderation/' + this.uid).remove();
		});
	}

	private emitAuth(): void
	{
		for (const handler of this.onAuthChanged) handler();
	}

	// ------------------------------------------------------------------
	// Lobbies + player data
	// ------------------------------------------------------------------

	public joinLobby(lobby: string): void
	{
		if (!this.enabled || !this.isSignedIn()) { this.notice('Set a User Name first'); return; }
		if (LOBBY_NAMES.indexOf(lobby) === -1) return;

		this.leaveLobby();
		this.lobby = lobby;
		this.inMultiplayer = true;

		this.lobbyMemberRef = this.db.ref('lobbies/' + lobby + '/members/' + this.uid);
		this.lobbyMemberRef.onDisconnect().remove();
		this.lobbyMemberRef.set({ uid: this.uid, username: this.username, joined: firebase.database.ServerValue.TIMESTAMP });

		if (this.presenceRef !== null) this.presenceRef.update({ lobby: lobby, username: this.username });

		this.playerRef = this.db.ref('lobbies/' + lobby + '/players/' + this.uid);
		this.playerRef.onDisconnect().remove();
		this.playersRef = this.db.ref('lobbies/' + lobby + '/players');
		this.listenRemotePlayers();

		this.vehicleRef = this.db.ref('lobbies/' + lobby + '/vehicles/' + this.uid);
		this.vehicleRef.onDisconnect().remove();
		this.vehiclesRef = this.db.ref('lobbies/' + lobby + '/vehicles');
		this.listenRemoteVehicles();

		this.playerSyncTimer = window.setInterval(() => {
			this.publishPlayer();
			this.publishVehicles();
		}, 100);
		this.publishPlayer();
		this.publishVehicles();

		this.voice.start();
		this.notice('Joined ' + lobby + '.');
	}

	public leaveLobby(): void
	{
		if (this.playerSyncTimer !== null) { window.clearInterval(this.playerSyncTimer); this.playerSyncTimer = null; }
		if (this.playersRef !== null) { this.playersRef.off(); this.playersRef = null; }
		if (this.vehiclesRef !== null) { this.vehiclesRef.off(); this.vehiclesRef = null; }
		if (this.vehicleRef !== null)
		{
			this.vehicleRef.onDisconnect().cancel();
			this.vehicleRef.remove();
			this.vehicleRef = null;
		}
		for (const key in this.remoteVehicles)
		{
			this.world.graphicsWorld.remove(this.remoteVehicles[key]);
			delete this.remoteVehicles[key];
		}
		if (this.playerRef !== null)
		{
			this.playerRef.onDisconnect().cancel();
			this.playerRef.remove();
			this.playerRef = null;
		}
		for (const uid in this.remotePlayers)
		{
			this.world.graphicsWorld.remove(this.remotePlayers[uid]);
			delete this.remotePlayers[uid];
		}
		if (this.lobbyMemberRef !== null)
		{
			this.lobbyMemberRef.onDisconnect().cancel();
			this.lobbyMemberRef.remove();
			this.lobbyMemberRef = null;
		}
		this.voice.stop();
		if (this.presenceRef !== null) this.presenceRef.update({ lobby: '' });
		this.lobby = null;
		this.inMultiplayer = false;
	}

	public getLobbyCounts(): { [lobby: string]: number }
	{
		return this.lobbyCounts;
	}

	private listenLobbies(): void
	{
		for (const lobby of LOBBY_NAMES)
		{
			this.db.ref('lobbies/' + lobby + '/members').on('value', (snap) => {
				this.lobbyCounts[lobby] = snap.exists() ? Object.keys(snap.val()).length : 0;
				for (const handler of this.onLobbiesChanged) handler(this.lobbyCounts);
			});
		}
	}

	private publishPlayer(): void
	{
		if (!this.enabled || !this.lobby || !this.isSignedIn()) return;
		const pos = this.world.camera.position;
		const forward = new THREE.Vector3();
		this.world.camera.getWorldDirection(forward);

		this.playerRef.update({
			uid: this.uid,
			username: this.username,
			x: pos.x,
			y: pos.y,
			z: pos.z,
			rx: forward.x,
			ry: forward.y,
			rz: forward.z,
			seen: firebase.database.ServerValue.TIMESTAMP,
		});
	}

	private publishVehicles(): void
	{
		if (!this.enabled || !this.lobby || !this.isSignedIn() || this.vehicleRef === null) return;

		const receiver = this.world.inputManager.inputReceiver as any;
		const controlled = receiver !== undefined && receiver !== null ? receiver.controlledObject : null;
		const mine = this.world.vehicles.filter((vehicle: any) =>
			vehicle.userData !== undefined && vehicle.userData.spawnedBy === this.uid);

		if (controlled !== null && controlled !== undefined && mine.indexOf(controlled) === -1) mine.push(controlled);

		for (let i = 0; i < mine.length; i++)
		{
			const vehicle = mine[i] as any;
			const p = vehicle.position;
			const q = vehicle.quaternion;
			this.vehicleRef.child('car' + i).update({
				uid: this.uid,
				username: this.username,
				key: 'car' + i,
				type: vehicle.entityType,
				x: p.x,
				y: p.y,
				z: p.z,
				qx: q.x,
				qy: q.y,
				qz: q.z,
				qw: q.w,
				seen: firebase.database.ServerValue.TIMESTAMP,
			});
		}
	}

	private listenRemoteVehicles(): void
	{
		if (this.vehiclesRef === null) return;

		this.vehiclesRef.on('child_added', (snap) => {
			if (snap.key !== this.uid) this.syncRemoteVehicle(this.uidFromVehicle(snap.val()), snap.key, snap.val());
		});
		this.vehiclesRef.on('child_changed', (snap) => {
			if (snap.key !== this.uid) this.syncRemoteVehicle(this.uidFromVehicle(snap.val()), snap.key, snap.val());
		});
		this.vehiclesRef.on('child_removed', (snap) => {
			const key = String(snap.key) + '_' + String(snap.val() && snap.val().key ? snap.val().key : '');
			const object = this.remoteVehicles[key];
			if (object !== undefined) { this.world.graphicsWorld.remove(object); delete this.remoteVehicles[key]; }
		});
	}

	private uidFromVehicle(data: any): string
	{
		return data !== null && typeof data.uid === 'string' ? data.uid : 'unknown';
	}

	private syncRemoteVehicle(uid: string, vehicleKey: string, data: any): void
	{
		if (data === null || uid === this.uid) return;

		const key = vehicleKey + '_' + (data.key || 'car');
		let object = this.remoteVehicles[key];
		if (object === undefined)
		{
			object = makeRemoteVehicle(data.username || uid);
			this.remoteVehicles[key] = object;
			this.world.graphicsWorld.add(object);
		}

		object.position.set(Number(data.x) || 0, Number(data.y) || 0, Number(data.z) || 0);
		object.quaternion.set(
			Number(data.qx) || 0,
			Number(data.qy) || 0,
			Number(data.qz) || 0,
			data.qw === undefined ? 1 : Number(data.qw)
		);
	}

	private listenRemotePlayers(): void
	{
		if (this.playersRef === null) return;

		this.playersRef.on('child_added', (snap) => this.syncRemotePlayer(snap.key, snap.val()));
		this.playersRef.on('child_changed', (snap) => this.syncRemotePlayer(snap.key, snap.val()));
		this.playersRef.on('child_removed', (snap) => {
			const object = this.remotePlayers[snap.key];
			if (object !== undefined) { this.world.graphicsWorld.remove(object); delete this.remotePlayers[snap.key]; }
		});
	}

	private syncRemotePlayer(uid: string, data: any): void
	{
		if (uid === this.uid || data === null) return;

		let object = this.remotePlayers[uid];
		if (object === undefined)
		{
			object = makeRemoteAvatar(data.username || uid);
			this.remotePlayers[uid] = object;
			this.world.graphicsWorld.add(object);
		}

		object.position.set(Number(data.x) || 0, Number(data.y) || 0, Number(data.z) || 0);
		const forward = new THREE.Vector3(Number(data.rx) || 0, Number(data.ry) || 0, Number(data.rz) || 1);
		if (forward.lengthSq() > 0.001) object.rotation.y = Math.atan2(forward.x, forward.z);
	}

	private installScenarioRestriction(): void
	{
		const original = this.world.launchScenario.bind(this.world);
		this.originalLaunchScenario = original;
		const scope = this;

		this.world.launchScenario = (scenarioID: string, loadingManager?: any) =>
		{
			if (scope.inMultiplayer && MULTIPLAYER_SCENARIOS.indexOf(scenarioID) === -1)
			{
				scope.notice('Scenario is restricted in multiplayer.');
				return;
			}
			original(scenarioID, loadingManager);
		};
	}

	// ------------------------------------------------------------------
	// Chat
	// ------------------------------------------------------------------

	public sendChat(text: string, channel: ChatChannel, radius: number): void
	{
		if (!this.enabled || !this.lobby || !this.isSignedIn()) return;
		const trimmed = text.trim();
		if (!trimmed) return;

		this.db.ref('chat/' + this.lobby + '/messages').push({
			uid: this.uid,
			username: this.username,
			text: trimmed,
			channel: channel,
			radius: radius,
			at: firebase.database.ServerValue.TIMESTAMP,
			position: this.world.camera.position.toArray(),
		});
	}

	public listenChat(): void
	{
		if (!this.enabled || !this.lobby) return;
		const ref = this.db.ref('chat/' + this.lobby + '/messages').limitToLast(40);
		ref.off();
		ref.on('child_added', (snap) => {
			const data = snap.val();
			if (data === null) return;
			for (const handler of this.onChatMessage) handler(data as ChatMessage);
		});
	}

	// ------------------------------------------------------------------
	// Admin (client-side name gate only — no secure identity in guest mode)
	// ------------------------------------------------------------------

	public getAdminData(): Promise<AdminUserRow[]>
	{
		if (!this.enabled || !this.isAdmin) return Promise.resolve([]);

		return new Promise<AdminUserRow[]>((resolve) => {
			this.db.ref('presence').once('value').then((snap) => {
				const rows: AdminUserRow[] = [];
				const value = snap.val() || {};
				for (const uid in value)
				{
					const p = value[uid];
					rows.push({
						uid,
						username: p.username || uid,
						online: p.online === true,
						lobby: p.lobby || '—',
						banned: false,
					});
				}
				this.db.ref('bans').once('value').then((banSnap) => {
					const bans = banSnap.val() || {};
					for (const row of rows) row.banned = bans[row.uid] !== undefined;
					resolve(rows);
				});
			});
		});
	}

	public kick(uid: string): void
	{
		if (!this.enabled || !this.isAdmin) return;
		this.db.ref('moderation/' + uid).set({ type: 'kick', uid: uid, by: this.username, at: Date.now() } as ModerationCommand);
	}

	public ban(uid: string): void
	{
		if (!this.enabled || !this.isAdmin) return;
		this.db.ref('moderation/' + uid).set({ type: 'ban', uid: uid, by: this.username, at: Date.now() } as ModerationCommand);
		this.db.ref('bans/' + uid).set({ by: this.username, at: Date.now() });
	}

	public getDatabase(): firebase.database.Database { return this.db; }
	public getAuth(): any { return { currentUser: this.user }; }

	public notice(message: string): void
	{
		for (const handler of this.onNotice) handler(message);
		this.world.console?.addMessage(message);
	}
}

function makeRemoteVehicle(name: string): THREE.Object3D
{
	const mesh = new THREE.Mesh(
		new THREE.BoxGeometry(1.2, 0.5, 2.4),
		new THREE.MeshBasicMaterial({ color: 0x888888, wireframe: true })
	);
	mesh.name = 'RemoteVehicle_' + name;
	mesh.userData.noLOD = true;
	return mesh;
}

function makeRemoteAvatar(name: string): THREE.Object3D
{
	const group = new THREE.Group();
	group.name = 'RemotePlayer_' + name;
	group.userData.noLOD = true;

	const body = new THREE.Mesh(
		new THREE.BoxGeometry(0.55, 1.1, 0.35),
		new THREE.MeshLambertMaterial({ color: 0xbbbbbb })
	);
	body.position.y = 0.55;

	const head = new THREE.Mesh(
		new THREE.SphereGeometry(0.25, 12, 12),
		new THREE.MeshLambertMaterial({ color: 0xffffff })
	);
	head.position.y = 1.3;

	group.add(body);
	group.add(head);
	return group;
}
