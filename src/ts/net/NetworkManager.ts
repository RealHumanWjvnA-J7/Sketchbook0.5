import firebase from 'firebase/app';
import * as CANNON from 'cannon';
import 'firebase/database';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';
import { SkeletonUtils } from 'three/examples/jsm/utils/SkeletonUtils';

import { World } from '../world/World';
import { Character } from '../characters/Character';
import { CollisionGroups } from '../enums/CollisionGroups';
import { firebaseConfig, firebaseConfigured } from './firebaseConfig';
import { VoiceChat } from './VoiceChat';
import { ChatMessage, ChatChannel } from './types';

const remoteLoader = new GLTFLoader();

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
	public updateOrder: number = 4.6;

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
	private remotePlayers: { [uid: string]: RemotePlayer } = {};
	private remoteVehicles: { [key: string]: THREE.Object3D } = {};
	private remotePlayerBodies: { [uid: string]: CANNON.Body } = {};
	private remoteVehicleBodies: { [key: string]: CANNON.Body } = {};
	private playerSyncTimer: number = null;
	private publishedVehicleKeys: string[] = [];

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
		this.publishedVehicleKeys = [];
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
			this.removeRemoteVehicle(key);
		}
		if (this.playerRef !== null)
		{
			this.playerRef.onDisconnect().cancel();
			this.playerRef.remove();
			this.playerRef = null;
		}
		for (const uid in this.remotePlayers)
		{
			this.world.graphicsWorld.remove(this.remotePlayers[uid].object);
			this.remotePlayers[uid].dispose();
			delete this.remotePlayers[uid];
		}
		for (const uid in this.remotePlayerBodies)
		{
			this.world.physicsWorld.remove(this.remotePlayerBodies[uid]);
			delete this.remotePlayerBodies[uid];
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

	public update(timeStep: number): void
	{
		for (const uid in this.remotePlayers)
		{
			this.remotePlayers[uid].update(timeStep);
		}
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

	private playerVehicleCollisionsEnabled(): boolean
	{
		return this.world.params === undefined || this.world.params.Player_Vehicle_Collisions !== false;
	}

	public applyRemoteCollisionFilter(enabled: boolean): void
	{
		for (const uid in this.remotePlayerBodies)
		{
			const body = this.remotePlayerBodies[uid];
			body.collisionFilterMask = enabled ? -1 : ~CollisionGroups.Vehicles;
			// If remote player is in a vehicle, remote car carries collision.
			if (this.remotePlayers[uid] !== undefined && this.remotePlayers[uid].object.visible === false) body.collisionResponse = false;
		}

		for (const key in this.remoteVehicleBodies)
		{
			const body = this.remoteVehicleBodies[key];
			body.collisionFilterMask = enabled ? -1 : ~CollisionGroups.Characters;
		}

		// Note `body.collisionFilterMask=0` is not needed; both sides check masks.
	}

	private publishPlayer(): void
	{
		if (!this.enabled || !this.lobby || !this.isSignedIn() || this.playerRef === null) return;

		const character = this.getLocalCharacter();
		if (character === null)
		{
			this.playerRef.update({ uid: this.uid, username: this.username, seen: firebase.database.ServerValue.TIMESTAMP });
			return;
		}

		const pos = new THREE.Vector3();
		character.getWorldPosition(pos);

		const inVehicle = character.controlledObject !== undefined && character.controlledObject !== null;
		const orientation = character.orientation;
		const rotation = orientation.lengthSq() > 0.001 ? Math.atan2(orientation.x, orientation.z) : 0;
		const animation = inVehicle ? 'sitting' : (character.currentAnimationName || 'idle');

		this.playerRef.update({
			uid: this.uid,
			username: this.username,
			x: pos.x,
			y: pos.y,
			z: pos.z,
			rotation: rotation,
			animation: animation,
			inVehicle: inVehicle,
			seen: firebase.database.ServerValue.TIMESTAMP,
		});
	}

	private getLocalCharacter(): Character | null
	{
		const receiver = this.world.inputManager.inputReceiver as any;
		if (receiver !== undefined && receiver !== null)
		{
			if (receiver.characterCapsule !== undefined) return receiver as Character;
			if (receiver.controllingCharacter !== undefined && receiver.controllingCharacter !== null) return receiver.controllingCharacter as Character;
		}
		if (this.world.characters.length > 0) return this.world.characters[0];
		return null;
	}

	private publishVehicles(): void
	{
		if (!this.enabled || !this.lobby || !this.isSignedIn() || this.vehicleRef === null) return;

		const receiver = this.world.inputManager.inputReceiver as any;
		const controlled = receiver !== undefined && receiver !== null ? receiver.controlledObject : null;
		const mine = this.world.vehicles.filter((vehicle: any) =>
			vehicle.userData !== undefined && vehicle.userData.spawnedBy === this.uid);

		if (controlled !== null && controlled !== undefined && mine.indexOf(controlled) === -1) mine.push(controlled);

		const currentKeys: string[] = [];

		for (let i = 0; i < mine.length; i++)
		{
			const vehicle = mine[i] as any;
			const p = vehicle.position;
			const q = vehicle.quaternion;
			const key = 'car' + i;
			currentKeys.push(key);
			this.vehicleRef.child(key).update({
				uid: this.uid,
				username: this.username,
				key: key,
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

		for (const oldKey of this.publishedVehicleKeys)
		{
			if (currentKeys.indexOf(oldKey) === -1) this.vehicleRef.child(oldKey).remove();
		}
		this.publishedVehicleKeys = currentKeys;
	}

	private listenRemoteVehicles(): void
	{
		if (this.vehiclesRef === null) return;

		this.vehiclesRef.on('child_added', (snap) => {
			if (snap.key !== this.uid) this.syncRemoteVehicleContainer(snap.key, snap.val());
		});
		this.vehiclesRef.on('child_changed', (snap) => {
			if (snap.key !== this.uid) this.syncRemoteVehicleContainer(snap.key, snap.val());
		});
		this.vehiclesRef.on('child_removed', (snap) => {
			this.removeRemoteVehiclesForUid(snap.key);
		});
	}

	private syncRemoteVehicleContainer(uid: string, container: any): void
	{
		if (container === null || uid === this.uid) return;

		const incomingKeys: { [key: string]: boolean } = {};
		for (const vehicleKey in container)
		{
			if (!container.hasOwnProperty(vehicleKey)) continue;
			const data = container[vehicleKey];
			if (data === null) continue;
			incomingKeys[uid + '_' + vehicleKey] = true;
			this.syncRemoteVehicle(uid, vehicleKey, data);
		}

		// Clear vehicles for this uid that are no longer in the incoming container.
		for (const key in this.remoteVehicles)
		{
			if (key.indexOf(uid + '_') !== 0) continue;
			if (incomingKeys[key] === true) continue;
			this.removeRemoteVehicle(key);
		}
	}

	private removeRemoteVehiclesForUid(uid: string): void
	{
		for (const key in this.remoteVehicles)
		{
			if (key.indexOf(uid + '_') !== 0) continue;
			this.removeRemoteVehicle(key);
		}
	}

	private removeRemoteVehicle(key: string): void
	{
		const object = this.remoteVehicles[key];
		if (object !== undefined) { this.world.graphicsWorld.remove(object); delete this.remoteVehicles[key]; }
		const body = this.remoteVehicleBodies[key];
		if (body !== undefined) { this.world.physicsWorld.remove(body); delete this.remoteVehicleBodies[key]; }
	}

	private uidFromVehicle(data: any): string
	{
		return data !== null && typeof data.uid === 'string' ? data.uid : 'unknown';
	}

	private syncRemoteVehicle(uid: string, vehicleKey: string, data: any): void
	{
		if (data === null || uid === this.uid) return;

		const key = uid + '_' + vehicleKey;
		let object = this.remoteVehicles[key];
		if (object === undefined)
		{
			const vehicleType = Number(data.type) || 2;
			object = makeRemoteVehicle(data.username || uid, vehicleType);
			this.remoteVehicles[key] = object;
			this.world.graphicsWorld.add(object);

			const body = new CANNON.Body({ mass: 0 });
			body.type = CANNON.Body.KINEMATIC;
			body.collisionFilterGroup = CollisionGroups.Vehicles;
			body.collisionFilterMask = this.playerVehicleCollisionsEnabled() ? -1 : ~CollisionGroups.Characters;

			let halfX = 0.65, halfY = 0.5, halfZ = 1.35;
			if (vehicleType === 1) { halfX = 1.4; halfY = 0.5; halfZ = 1.5; }
			else if (vehicleType === 3) { halfX = 1.1; halfY = 0.5; halfZ = 1.4; }

			body.addShape(new CANNON.Box(new CANNON.Vec3(halfX, halfY, halfZ)));
			this.world.physicsWorld.addBody(body);
			this.remoteVehicleBodies[key] = body;
		}

			const px = Number(data.x) || 0, py = Number(data.y) || 0, pz = Number(data.z) || 0;
		const qx = Number(data.qx) || 0, qy = Number(data.qy) || 0, qz = Number(data.qz) || 0;
		const qw = data.qw === undefined ? 1 : Number(data.qw);

		object.position.set(px, py, pz);
		object.quaternion.set(qx, qy, qz, qw);

		const body = this.remoteVehicleBodies[key];
		if (body !== undefined)
		{
			body.position.set(px, py, pz);
			body.quaternion.set(qx, qy, qz, qw);
			body.velocity.setZero();
			body.angularVelocity.setZero();
		}
	}

	private listenRemotePlayers(): void
	{
		if (this.playersRef === null) return;

		this.playersRef.on('child_added', (snap) => this.syncRemotePlayer(snap.key, snap.val()));
		this.playersRef.on('child_changed', (snap) => this.syncRemotePlayer(snap.key, snap.val()));
		this.playersRef.on('child_removed', (snap) => {
			const remote = this.remotePlayers[snap.key];
			if (remote !== undefined)
			{
				this.world.graphicsWorld.remove(remote.object);
				remote.dispose();
				delete this.remotePlayers[snap.key];
				if (this.remotePlayerBodies[snap.key] !== undefined)
				{
					this.world.physicsWorld.remove(this.remotePlayerBodies[snap.key]);
					delete this.remotePlayerBodies[snap.key];
				}
			}
		});
	}

	private syncRemotePlayer(uid: string, data: any): void
	{
		if (uid === this.uid || data === null) return;

		let remote = this.remotePlayers[uid];
		if (remote === undefined)
		{
			remote = new RemotePlayer(data.username || uid);
			this.remotePlayers[uid] = remote;
			this.world.graphicsWorld.add(remote.object);

			const body = new CANNON.Body({ mass: 0 });
			body.type = CANNON.Body.KINEMATIC;
			body.collisionFilterGroup = CollisionGroups.Characters;
			body.collisionFilterMask = this.playerVehicleCollisionsEnabled() ? -1 : ~CollisionGroups.Vehicles;
			body.addShape(new CANNON.Box(new CANNON.Vec3(0.25, 0.57, 0.25)));
			this.world.physicsWorld.addBody(body);
			this.remotePlayerBodies[uid] = body;
			remote.setupMaterials((material) => {
				this.world.sky?.csm?.setupMaterial(material);
				material.needsUpdate = true;
			});
		}

		remote.object.position.set(Number(data.x) || 0, Number(data.y) || 0, Number(data.z) || 0);

		if (typeof data.rotation === 'number')
		{
			remote.object.rotation.y = data.rotation;
		}
		else
		{
			// Backwards compatibility with older camera-direction packets.
			const forward = new THREE.Vector3(Number(data.rx) || 0, Number(data.ry) || 0, Number(data.rz) || 1);
			if (forward.lengthSq() > 0.001) remote.object.rotation.y = Math.atan2(forward.x, forward.z);
		}

		remote.play(data.animation || 'idle');
		remote.setInVehicle(data.inVehicle === true);

		const body = this.remotePlayerBodies[uid];
		if (body !== undefined)
		{
			body.position.set(Number(data.x) || 0, Number(data.y) || 0, Number(data.z) || 0);
			body.velocity.setZero();
			body.angularVelocity.setZero();
			if (typeof data.rotation === 'number')
			{
				body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), data.rotation);
			}
			body.collisionResponse = data.inVehicle === true ? false : true;
		}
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

function makeRemoteVehicle(name: string, vehicleType: number): THREE.Object3D
{
	const object = new THREE.Group();
	object.name = 'RemoteVehicle_' + name;
	object.userData.noLOD = true;

	let asset = 'car';
	if (vehicleType === 1) asset = 'airplane';
	else if (vehicleType === 3) asset = 'heli';

	remoteLoader.load('build/assets/' + asset + '.glb', (gltf: any) =>
	{
		const scene = gltf.scene.clone(true);
		scene.traverse((child: any) =>
		{
			if (child.isMesh)
			{
				child.castShadow = true;
				child.receiveShadow = true;
			}
			if (child.userData !== undefined && (child.userData.data === 'collision' || child.userData.data === 'navmesh')) child.visible = false;
		});
		object.add(scene);
	});

	return object;
}

class RemotePlayer
{
	public object: THREE.Group;
	public username: string;

	private mixer: THREE.AnimationMixer = null;
	private animations: THREE.AnimationClip[] = [];
	private currentAnimation: string = '';
	private inVehicle: boolean = false;
	private disposed: boolean = false;

	constructor(name: string)
	{
		this.username = name;
		this.object = new THREE.Group();
		this.object.name = 'RemotePlayer_' + name;
		this.object.userData.noLOD = true;

		remoteLoader.load('build/assets/boxman.glb', (gltf: any) =>
		{
			if (this.disposed) return;

			const scene = SkeletonUtils.clone(gltf.scene) as THREE.Object3D;
			scene.position.y = -0.57;
			scene.traverse((child: any) =>
			{
				if (child.isMesh)
				{
					child.castShadow = true;
					child.receiveShadow = true;
				}
			});

			this.object.add(scene);
			this.mixer = new THREE.AnimationMixer(scene);
			this.animations = gltf.animations || [];
			this.currentAnimation = '';
			this.play('idle');
		});
	}

	public play(animationName: string): void
	{
		if (animationName === this.currentAnimation) return;
		this.currentAnimation = animationName;

		if (this.mixer === null || this.animations.length === 0) return;

		const clip = THREE.AnimationClip.findByName(this.animations, animationName);
		if (clip === undefined || clip === null)
		{
			if (animationName !== 'idle') this.play('idle');
			return;
		}

		const action = this.mixer.clipAction(clip);
		if (action === null || action === undefined) return;
		this.mixer.stopAllAction();
		action.fadeIn(0.12);
		action.play();
	}

	public setInVehicle(inVehicle: boolean): void
	{
		if (this.inVehicle === inVehicle) return;
		this.inVehicle = inVehicle;
		this.object.visible = !inVehicle;
	}

	public update(timeStep: number): void
	{
		if (this.mixer !== null) this.mixer.update(timeStep);
	}

	public setupMaterials(callback: (material: THREE.Material) => void): void
	{
		this.object.traverse((child) => {
			const mesh = child as THREE.Mesh;
			if (!mesh.isMesh || mesh.material === undefined || mesh.material === null) return;
			if (Array.isArray(mesh.material)) mesh.material.forEach(callback); else callback(mesh.material);
		});

		// Materials may load after setup; re-run once scene has children.
		const interval = window.setInterval(() => {
			if (this.disposed || this.object.children.length === 0) return;
			window.clearInterval(interval);
			this.object.traverse((child) => {
				const mesh = child as THREE.Mesh;
				if (!mesh.isMesh || mesh.material === undefined || mesh.material === null) return;
				if (Array.isArray(mesh.material)) mesh.material.forEach(callback); else callback(mesh.material);
			});
		}, 100);
	}

	public dispose(): void
	{
		this.disposed = true;
		if (this.mixer !== null) { this.mixer.stopAllAction(); this.mixer = null; }
	}
}
