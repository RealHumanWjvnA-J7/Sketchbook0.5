import firebase from 'firebase/app';
import * as CANNON from 'cannon';
import 'firebase/database';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';
import { SkeletonUtils } from 'three/examples/jsm/utils/SkeletonUtils';

import { World } from '../world/World';
import { Character } from '../characters/Character';
import { Car } from '../vehicles/Car';
import { Truck } from '../vehicles/Truck';
import { Van } from '../vehicles/Van';
import { Coupe } from '../vehicles/Coupe';
import { Hatchback } from '../vehicles/Hatchback';
import { Offroad } from '../vehicles/Offroad';
import { SeatType } from '../enums/SeatType';
import { CollisionGroups } from '../enums/CollisionGroups';
import { firebaseConfig, firebaseConfigured } from './firebaseConfig';
import { VoiceChat } from './VoiceChat';
import { ChatMessage, ChatChannel } from './types';
import { VehicleSeat } from '../vehicles/VehicleSeat';
import { VehicleEntryInstance } from '../characters/VehicleEntryInstance';
import { applyPlayerTexture } from '../characters/PlayerTexture';

const remoteLoader = new GLTFLoader();

const SHARED_VEHICLE_MODELS = ['car', 'truck', 'van', 'coupe', 'hatchback', 'offroad'];

function normalizeVehicleModel(value: any): string
{
	return SHARED_VEHICLE_MODELS.indexOf(value) !== -1 ? value : 'car';
}

function finiteNumber(value: any, fallback: number = 0): number
{
	const numeric = Number(value);
	return isFinite(numeric) ? numeric : fallback;
}

function vehicleSeatName(seat: VehicleSeat, index: number): string
{
	return seat !== null && seat !== undefined && seat.seatPointObject !== undefined && seat.seatPointObject !== null && seat.seatPointObject.name
		? seat.seatPointObject.name
		: 'seat_' + String(index + 1);
}

function createSharedVehicle(model: string, gltf: any): Car
{
	switch (model)
	{
		case 'truck': return new Truck(gltf);
		case 'van': return new Van(gltf);
		case 'coupe': return new Coupe(gltf);
		case 'hatchback': return new Hatchback(gltf);
		case 'offroad': return new Offroad(gltf);
		default: return new Car(gltf);
	}
}

export const LOBBY_NAMES: string[] = [];
for (let i = 1; i <= 10; i++) LOBBY_NAMES.push('Lobby' + i);

export const MULTIPLAYER_SCENARIOS: string[] = [
	'stunt_2',	// Loop Ramp
	'stunt_1',	// Mega Ramp
	'default',	// Free Roam (Default)
	'default001',	// Free Roam (Aviation)
	'harbor_free',	// Harbor Island
	'wild_free'	// Wildwood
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
	public onChatCleared: Array<() => void> = [];
	public onAdminData: Array<(users: AdminUserRow[]) => void> = [];
	public onNotice: Array<(message: string) => void> = [];
	public updateOrder: number = 4.6;
	public sendMs: number = 0;
	public recvMs: number = 0;
	public pingMs: number = 0;

	private app: firebase.app.App = null;
	private db: firebase.database.Database = null;
	private presenceRef: firebase.database.Reference = null;
	private lobbyMemberRef: firebase.database.Reference = null;
	private playerRef: firebase.database.Reference = null;
	private playersRef: firebase.database.Reference = null;
	private vehicleRef: firebase.database.Reference = null;
	private vehicleRequestsRef: firebase.database.Reference = null;
	private vehicleTransfersRef: firebase.database.Reference = null;
	private vehicleSeatsRef: firebase.database.Reference = null;
	private vehiclesRef: firebase.database.Reference = null;
	private moderationListener: firebase.database.Reference = null;
	private lobbyCounts: { [lobby: string]: number } = {};
	private originalLaunchScenario: (scenarioID: string, loadingManager?: any) => void;
	private remotePlayers: { [uid: string]: RemotePlayer } = {};
	private remoteVehicles: { [key: string]: THREE.Object3D } = {};
	private remotePlayerBodies: { [uid: string]: CANNON.Body } = {};
	private remoteVehicleBodies: { [key: string]: CANNON.Body } = {};
	private remoteVehicleMeta: { [key: string]: { ownerUid: string; vehicleKey: string; type: number } } = {};
	private remoteSeatClaims: { [vehicleKey: string]: { [seatName: string]: string } } = {};
	// Server-arbitrated seat registry mirror: ownerUid -> vehicleKey -> seatName -> holder uid.
	private seatRegistry: { [ownerUid: string]: { [vehicleKey: string]: { [seatName: string]: string } } } = {};
	private pendingSeatClaims: { [key: string]: boolean } = {};
	private playerSyncTimer: number = null;
	private publishedVehicleKeys: string[] = [];
	private publishedSpawnCount: number = -1;
	private serverTimeOffset: number = 0;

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
			this.db.ref('.info/serverTimeOffset').on('value', (snap) => {
				this.serverTimeOffset = Number(snap.val()) || 0;
			});
			this.db.ref('.info/serverTimeOffset').on('value', (snap) => {
				this.serverTimeOffset = Number(snap.val()) || 0;
			});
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
		this.publishedSpawnCount = -1;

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

		// Server-arbitrated seat registry (transactions in tryClaimSeat).
		this.seatRegistry = {};
		this.pendingSeatClaims = {};
		this.vehicleSeatsRef = this.db.ref('lobbies/' + lobby + '/vehicleSeats');
		this.vehicleSeatsRef.on('value', (snap) => {
			const value = snap.val();
			this.seatRegistry = value !== null && typeof value === 'object' ? value : {};
		});

		this.vehicleRequestsRef = this.db.ref('vehicleRequests/' + this.uid);
		this.vehicleRequestsRef.on('child_added', (snap) => {
			const request = snap.val();
			this.handleVehicleRequest(request);
			this.vehicleRequestsRef.child(snap.key).remove();
		});

		this.vehicleTransfersRef = this.db.ref('vehicleTransfers/' + this.uid);
		this.vehicleTransfersRef.on('child_added', (snap) => {
			const transfer = snap.val();
			this.receiveTransferredCar(transfer);
			this.vehicleTransfersRef.child(snap.key).remove();
		});

		this.playerSyncTimer = window.setInterval(() => {
			this.publishPlayer();
			this.publishVehicles();
		}, 1000 / 60);
		this.publishPlayer();
		this.publishVehicles();

		this.voice.setMode(this.world.params?.Voice_Mode === 1 ? 'full' : 'proximity');
		if (this.world.params?.Voice_Enabled === true) this.voice.start();
		else this.voice.stop();
		this.notice('Joined ' + lobby + '.');
	}

	public leaveLobby(): void
	{
		if (this.playerSyncTimer !== null) { window.clearInterval(this.playerSyncTimer); this.playerSyncTimer = null; }

		// Release remote-passenger reservations explicitly on leave as well as
		// relying on the owner's player-disconnect listener.
		for (const character of this.world.characters)
		{
			const occupyingSeat = character.occupyingSeat;
			if (occupyingSeat !== null && occupyingSeat !== undefined && occupyingSeat.remoteClaim !== null && occupyingSeat.remoteClaim !== undefined)
			{
				this.releaseRemoteVehicleSeat(occupyingSeat.remoteClaim);
				occupyingSeat.remoteClaim = null;
				occupyingSeat.occupiedBy = null;
				character.occupyingSeat = null;
			}
		}
		if (this.db !== null && this.lobby && this.uid)
		{
			this.db.ref('lobbies/' + this.lobby + '/spawns/' + this.uid + '/count').set(0);
		}
		this.publishedSpawnCount = -1;
		this.publishedVehicleKeys = [];
		this.remoteSeatClaims = {};
		this.seatRegistry = {};
		this.pendingSeatClaims = {};
		if (this.vehicleSeatsRef !== null) { this.vehicleSeatsRef.off(); this.vehicleSeatsRef = null; }
		if (this.playersRef !== null) { this.playersRef.off(); this.playersRef = null; }
		if (this.vehiclesRef !== null) { this.vehiclesRef.off(); this.vehiclesRef = null; }
		if (this.vehicleRequestsRef !== null) { this.vehicleRequestsRef.off(); this.vehicleRequestsRef = null; }
		if (this.vehicleTransfersRef !== null) { this.vehicleTransfersRef.off(); this.vehicleTransfersRef = null; }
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

		// Rendered remote vehicles track their physics bodies with short dead
		// reckoning instead of exponential trailing (which made shared cars and
		// their seated players visibly lag behind the driver).
		const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
		for (const key in this.remoteVehicles)
		{
			if (!this.remoteVehicles.hasOwnProperty(key)) continue;
			const object = this.remoteVehicles[key];
			const targetPosition = object.userData.remoteTargetPosition as THREE.Vector3;
			const targetQuaternion = object.userData.remoteTargetQuaternion as THREE.Quaternion;
			if (targetPosition === undefined) continue;
			const velocity = object.userData.remoteVelocity as THREE.Vector3;
			const lastAt = Number(object.userData.remoteLastPacketAt) || now;
			const age = Math.max(0, Math.min(.12, (now - lastAt) / 1000));
			object.position.copy(targetPosition);
			if (velocity !== undefined) object.position.addScaledVector(velocity, age);
			if (targetQuaternion !== undefined) object.quaternion.copy(targetQuaternion).normalize();
		}
		void timeStep;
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
			body.collisionFilterGroup = CollisionGroups.Characters;
			body.collisionFilterMask = enabled ? -1 : ~CollisionGroups.Vehicles;
			body.allowSleep = false;
			for (const shape of body.shapes)
			{
				shape.collisionFilterGroup = CollisionGroups.Characters;
				shape.collisionFilterMask = enabled
					? ~CollisionGroups.TrimeshColliders
					: ~(CollisionGroups.TrimeshColliders | CollisionGroups.Vehicles);
			}
		}

		for (const key in this.remoteVehicleBodies)
		{
			const body = this.remoteVehicleBodies[key];
			body.collisionFilterGroup = CollisionGroups.Vehicles;
			body.collisionFilterMask = enabled ? -1 : ~CollisionGroups.Characters;
			body.allowSleep = false;
			for (const shape of body.shapes)
			{
				shape.collisionFilterGroup = CollisionGroups.Vehicles;
				shape.collisionFilterMask = enabled
					? ~CollisionGroups.TrimeshColliders
					: ~(CollisionGroups.TrimeshColliders | CollisionGroups.Characters);
			}
		}
	}

	/** Teleported kinematic proxies must stay awake with fresh AABBs/interpolation. */
	private syncRemoteBodyPose(body: CANNON.Body, x: number, y: number, z: number, quaternion?: CANNON.Quaternion): void
	{
		body.position.set(x, y, z);
		body.previousPosition.copy(body.position);
		body.interpolatedPosition.copy(body.position);
		if (quaternion !== undefined)
		{
			body.quaternion.copy(quaternion);
			(body as any).previousQuaternion.copy(quaternion);
			body.interpolatedQuaternion.copy(quaternion);
		}
		body.velocity.setZero();
		body.angularVelocity.setZero();
		body.allowSleep = false;
		body.aabbNeedsUpdate = true;
		body.wakeUp();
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

		const occupyingSeat = character.occupyingSeat;
		const inVehicle = occupyingSeat !== null && occupyingSeat !== undefined;
		let vehicleOwnerUid = '';
		let vehicleKey = '';
		let seatName = '';
		if (inVehicle)
		{
			const vehicle = occupyingSeat.vehicle as any;
			const remoteClaim = occupyingSeat.remoteClaim;
			vehicleOwnerUid = remoteClaim?.ownerUid || vehicle?.userData?.vehicleOwnerUid || this.uid;
			vehicleKey = remoteClaim?.vehicleKey || vehicle?.userData?.publishedKey || vehicle?.userData?.originalKey || '';
			seatName = remoteClaim?.seatName || occupyingSeat.seatPointObject?.name || '';
		}

		let rotation = 0;
		if (inVehicle)
		{
			const vehicle = occupyingSeat.vehicle as any;
			if (vehicle?.quaternion !== undefined)
			{
				const euler = new THREE.Euler().setFromQuaternion(vehicle.quaternion, 'YXZ');
				rotation = euler.y;
			}
		}
		else
		{
			const orientation = character.orientation;
			rotation = orientation.lengthSq() > 0.001 ? Math.atan2(orientation.x, orientation.z) : 0;
		}
		const animation = character.currentAnimationName || (inVehicle ? 'driving' : 'idle');

		this.trackSend(this.playerRef.update({
			uid: this.uid,
			username: this.username,
			x: pos.x,
			y: pos.y,
			z: pos.z,
			rotation: rotation,
			animation: animation,
			inVehicle: inVehicle,
			vehicleOwnerUid: vehicleOwnerUid,
			vehicleKey: vehicleKey,
			seatName: seatName,
			seen: firebase.database.ServerValue.TIMESTAMP,
		}));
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
		const spawnedCount = this.world.vehicles.filter((vehicle: any) =>
			vehicle.userData !== undefined && vehicle.userData.spawnedBy === this.uid).length;
		const mine = this.world.vehicles.filter((vehicle: any) =>
			vehicle.userData !== undefined && (vehicle.userData.spawnedBy === this.uid || vehicle.userData.claimedBy === this.uid));

		if (controlled !== null && controlled !== undefined && mine.indexOf(controlled) === -1) mine.push(controlled);

		// Keep the per-player spawn count tied to actual spawned vehicles, not claims or scenario cars.
		const nextSpawnCount = Math.min(3, spawnedCount);
		if (nextSpawnCount !== this.publishedSpawnCount)
		{
			this.db.ref('lobbies/' + this.lobby + '/spawns/' + this.uid + '/count').set(nextSpawnCount);
			this.publishedSpawnCount = nextSpawnCount;
		}

		const currentKeys: string[] = [];

		for (let i = 0; i < mine.length; i++)
		{
			const vehicle = mine[i] as any;
			const p = vehicle.position;
			const q = vehicle.quaternion;
			const key = 'car' + i;
			currentKeys.push(key);
			if (vehicle.userData === undefined) vehicle.userData = {};
			vehicle.userData.publishedKey = key;
			vehicle.userData.vehicleOwnerUid = this.uid;

			const localCharacter = this.getLocalCharacter();
			const remoteClaims = this.remoteSeatClaims[key] || {};
			const occupants: { [seatName: string]: string } = {};
			const seats = vehicle.seats || [];
			for (let seatIndex = 0; seatIndex < seats.length; seatIndex++)
			{
				const seat = seats[seatIndex];
				if (seat === null || seat === undefined) continue;
				const name = vehicleSeatName(seat, seatIndex);
				if (seat.occupiedBy !== null && seat.occupiedBy !== undefined)
				{
					occupants[name] = seat.occupiedBy === localCharacter ? this.uid : 'local';
				}
			}
			for (const name in remoteClaims)
			{
				if (remoteClaims.hasOwnProperty(name)) occupants[name] = remoteClaims[name];
			}
			const registryClaims = this.seatRegistry[this.uid]?.[key] || {};
			for (const name in registryClaims)
			{
				if (registryClaims.hasOwnProperty(name)) occupants[name] = registryClaims[name];
			}

			this.trackSend(this.vehicleRef.child(key).update({
				uid: this.uid,
				username: this.username,
				key: key,
				type: vehicle.entityType,
				vehicleModel: vehicle.userData.vehicleModel || 'car',
				x: p.x,
				y: p.y,
				z: p.z,
				qx: q.x,
				qy: q.y,
				qz: q.z,
				qw: q.w,
				wheels: getPublishedWheels(vehicle),
				occupiedSeats: Object.keys(occupants),
				occupants: occupants,
				seen: firebase.database.ServerValue.TIMESTAMP,
			}));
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
		delete this.remoteVehicleMeta[key];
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
		const isNewVehicle = object === undefined;
		if (isNewVehicle)
		{
			const vehicleType = Number(data.type) || 2;
			const vehicleModel = normalizeVehicleModel(data.vehicleModel);
			object = makeRemoteVehicle(data.username || uid, vehicleType, key, vehicleModel);
			this.remoteVehicles[key] = object;
			this.world.graphicsWorld.add(object);

			const body = new CANNON.Body({ mass: 0 });
			body.type = CANNON.Body.KINEMATIC;
			body.allowSleep = false;
			body.collisionFilterGroup = CollisionGroups.Vehicles;
			body.collisionFilterMask = this.playerVehicleCollisionsEnabled() ? -1 : ~CollisionGroups.Characters;

			let halfX = 0.65, halfY = 0.5, halfZ = 1.35;
			if (vehicleType === 1) { halfX = 1.4; halfY = 0.5; halfZ = 1.5; }
			else if (vehicleType === 3) { halfX = 1.1; halfY = 0.5; halfZ = 1.4; }
			else if (vehicleType === 2 && vehicleModel === 'truck')
			{
				halfX = 0.68; halfY = 0.52; halfZ = 1.71;
			}
			else if (vehicleType === 2 && vehicleModel === 'van')
			{
				halfX = 0.66; halfY = 0.55; halfZ = 1.55;
			}
			else if (vehicleType === 2 && vehicleModel === 'coupe')
			{
				halfX = 0.64; halfY = 0.52; halfZ = 1.49;
			}
			else if (vehicleType === 2 && vehicleModel === 'hatchback')
			{
				halfX = 0.62; halfY = 0.55; halfZ = 1.34;
			}
			else if (vehicleType === 2 && vehicleModel === 'offroad')
			{
				halfX = 0.71; halfY = 0.55; halfZ = 1.38;
			}

			const shape = new CANNON.Box(new CANNON.Vec3(halfX, halfY, halfZ));
			shape.collisionFilterGroup = CollisionGroups.Vehicles;
			shape.collisionFilterMask = this.playerVehicleCollisionsEnabled()
				? ~CollisionGroups.TrimeshColliders
				: ~(CollisionGroups.TrimeshColliders | CollisionGroups.Characters);
			body.addShape(shape);
			this.world.physicsWorld.addBody(body);
			this.remoteVehicleBodies[key] = body;
			this.remoteVehicleMeta[key] = { ownerUid: uid, vehicleKey: vehicleKey, type: Number(data.type) || 2 };
		}

			const px = finiteNumber(data.x), py = finiteNumber(data.y), pz = finiteNumber(data.z);
		const qx = finiteNumber(data.qx), qy = finiteNumber(data.qy), qz = finiteNumber(data.qz);
		const qw = data.qw === undefined ? 1 : finiteNumber(data.qw, 1);
		const quaternionLengthSq = qx * qx + qy * qy + qz * qz + qw * qw;

		if (object.userData.remoteTargetPosition === undefined) object.userData.remoteTargetPosition = new THREE.Vector3();
		if (object.userData.remoteTargetQuaternion === undefined) object.userData.remoteTargetQuaternion = new THREE.Quaternion();
		if (object.userData.remoteVelocity === undefined) object.userData.remoteVelocity = new THREE.Vector3();
		const targetPosition = object.userData.remoteTargetPosition as THREE.Vector3;
		const targetQuaternion = object.userData.remoteTargetQuaternion as THREE.Quaternion;
		const packetNow = typeof performance !== 'undefined' ? performance.now() : Date.now();
		const lastPacketAt = Number(object.userData.remoteLastPacketAt) || 0;
		const packetDt = (packetNow - lastPacketAt) / 1000;
		if (!isNewVehicle && packetDt > .001 && packetDt < .25)
		{
			const velocity = object.userData.remoteVelocity as THREE.Vector3;
			velocity.set((px - targetPosition.x) / packetDt, (py - targetPosition.y) / packetDt, (pz - targetPosition.z) / packetDt);
			if (velocity.length() > 45) velocity.setLength(45);
			if (!isFinite(velocity.x) || !isFinite(velocity.y) || !isFinite(velocity.z)) velocity.set(0, 0, 0);
		}
		object.userData.remoteLastPacketAt = packetNow;
		targetPosition.set(px, py, pz);
		if (quaternionLengthSq > 0.000001 && isFinite(quaternionLengthSq)) targetQuaternion.set(qx, qy, qz, qw).normalize();
		else targetQuaternion.set(0, 0, 0, 1);

		if (isNewVehicle)
		{
			object.position.copy(targetPosition); object.quaternion.copy(targetQuaternion);

			// Dedupe: a remote proxy at this spot supersedes an uncontrolled local
			// scenario copy of the same logical vehicle (prevents double spawn-ins).
			for (const localVehicle of this.world.vehicles.slice())
			{
				if (localVehicle.entityType !== 2) continue;
				if (localVehicle.controllingCharacter !== undefined && localVehicle.controllingCharacter !== null) continue;
				const dx = localVehicle.position.x - px; const dz = localVehicle.position.z - pz;
				if (Math.abs(localVehicle.position.y - py) < 3 && Math.sqrt(dx * dx + dz * dz) < 2.5)
				{
					this.world.remove(localVehicle);
					break;
				}
			}
		}
		object.userData.occupiedSeats = Array.isArray(data.occupiedSeats) ? data.occupiedSeats.slice() : [];
		object.userData.occupants = data.occupants !== undefined && data.occupants !== null ? data.occupants : {};
		this.noteReceive(data.seen);
		syncRemoteWheels(object, data.wheels);

		const body = this.remoteVehicleBodies[key];
		if (body !== undefined)
		{
			const syncedQuaternion = new CANNON.Quaternion(qx, qy, qz, qw);
			if (quaternionLengthSq > 0.000001 && isFinite(quaternionLengthSq)) syncedQuaternion.normalize();
			else syncedQuaternion.set(0, 0, 0, 1);
			this.syncRemoteBodyPose(body, px, py, pz, syncedQuaternion);
		}
	}

	private listenRemotePlayers(): void
	{
		if (this.playersRef === null) return;

		this.playersRef.on('child_added', (snap) => this.syncRemotePlayer(snap.key, snap.val()));
		this.playersRef.on('child_changed', (snap) => this.syncRemotePlayer(snap.key, snap.val()));
		this.playersRef.on('child_removed', (snap) => {
			this.releaseRemoteSeatClaimsForUid(snap.key);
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
			body.allowSleep = false;
			body.collisionFilterGroup = CollisionGroups.Characters;
			body.collisionFilterMask = this.playerVehicleCollisionsEnabled() ? -1 : ~CollisionGroups.Vehicles;
			const shape = new CANNON.Box(new CANNON.Vec3(0.25, 0.57, 0.25));
			shape.collisionFilterGroup = CollisionGroups.Characters;
			shape.collisionFilterMask = this.playerVehicleCollisionsEnabled()
				? ~CollisionGroups.TrimeshColliders
				: ~(CollisionGroups.TrimeshColliders | CollisionGroups.Vehicles);
			body.addShape(shape);
			this.world.physicsWorld.addBody(body);
			this.remotePlayerBodies[uid] = body;
			remote.setupMaterials((material) => {
				this.world.sky?.csm?.setupMaterial(material);
				material.needsUpdate = true;
			});
		}

		const px = finiteNumber(data.x), py = finiteNumber(data.y), pz = finiteNumber(data.z);
		let rotationY = 0;

		if (typeof data.rotation === 'number' && isFinite(data.rotation)) rotationY = data.rotation;
		else
		{
			const forward = new THREE.Vector3(finiteNumber(data.rx), finiteNumber(data.ry), finiteNumber(data.rz, 1));
			if (forward.lengthSq() > 0.001) rotationY = Math.atan2(forward.x, forward.z);
		}

		this.noteReceive(data.seen);

		const inVehicle = data.inVehicle === true;
		const position = new THREE.Vector3(px, py, pz);
		remote.play(data.animation || (inVehicle ? 'driving' : 'idle'));
		remote.setInVehicle(inVehicle);
		if (inVehicle)
		{
			const vehicleOwnerUid = typeof data.vehicleOwnerUid === 'string' ? data.vehicleOwnerUid : '';
			const vehicleKey = typeof data.vehicleKey === 'string' ? data.vehicleKey : '';
			const seatName = typeof data.seatName === 'string' ? data.seatName : '';
			const remoteVehicle = this.remoteVehicles[vehicleOwnerUid + '_' + vehicleKey];
			const seatPointObject = remoteVehicle !== undefined && seatName !== '' ? remoteVehicle.getObjectByName(seatName) : null;
			if (remoteVehicle !== undefined && seatPointObject !== null && seatPointObject !== undefined)
			{
				remote.attachToSeat(remoteVehicle, seatPointObject);
			}
			else
			{
				// Never make a remote player invisible. Until shared vehicle +
				// seat data streams in, keep the last synchronized world pose;
				// switch to exact seat attachment as soon as matching data exists.
				remote.detachFromVehicle(this.world.graphicsWorld, position, rotationY);
			}
		}
		else remote.detachFromVehicle(this.world.graphicsWorld, position, rotationY);

		const body = this.remotePlayerBodies[uid];
		if (body !== undefined)
		{
			const syncedQuaternion = new CANNON.Quaternion();
			syncedQuaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), rotationY);
			this.syncRemoteBodyPose(body, px, py, pz, syncedQuaternion);
			body.collisionResponse = data.inVehicle === true ? false : true;
		}
	}

	private findPublishedVehicle(key: string): any
	{
		for (const vehicle of this.world.vehicles)
		{
			const v = vehicle as any;
			if (v.userData !== undefined && v.userData.publishedKey === key && v.userData.vehicleOwnerUid === this.uid) return v;
		}

		// Fallback while the first publish tick has not tagged keys yet.
		if (key.indexOf('car') === 0)
		{
			const index = parseInt(key.slice(3), 10);
			if (!isNaN(index))
			{
				const controlled = (this.world.inputManager.inputReceiver as any)?.controlledObject;
				const mine = this.world.vehicles.filter((v: any) =>
					v.userData !== undefined && v.userData.spawnedBy === this.uid);
				if (controlled !== null && controlled !== undefined && mine.indexOf(controlled) === -1) mine.push(controlled);
				return mine[index];
			}
		}

		return null;
	}

	private seatRegistryRef(ownerUid: string, vehicleKey: string, seatName: string): firebase.database.Reference
	{
		return this.db.ref('lobbies/' + this.lobby + '/vehicleSeats/' + ownerUid + '/' + vehicleKey + '/' + seatName);
	}

	/** Server-arbitrated claim: exactly one holder wins per seat, even on simultaneous requests. */
	private tryClaimSeat(ownerUid: string, vehicleKey: string, seatName: string, uid: string): Promise<boolean>
	{
		if (!this.enabled || !this.lobby || !this.isSignedIn() || this.db === null || ownerUid === '' || vehicleKey === '' || seatName === '') return Promise.resolve(false);
		const ref = this.seatRegistryRef(ownerUid, vehicleKey, seatName);
		return ref.transaction((current) => (current === null || current === undefined || current === uid) ? uid : undefined).then((result) =>
		{
			if (result.committed) ref.onDisconnect().remove();
			return result.committed;
		}).catch(() => false);
	}

	private releaseSeatRegistry(ownerUid: string, vehicleKey: string, seatName: string, uid: string): void
	{
		if (!this.enabled || !this.lobby || this.db === null || ownerUid === '' || vehicleKey === '' || seatName === '') return;
		const ref = this.seatRegistryRef(ownerUid, vehicleKey, seatName);
		ref.transaction((current) => current === uid ? null : undefined).then((result) =>
		{
			if (result.committed) ref.onDisconnect().cancel();
		}).catch(() => { /* ignore */ });
	}

	private handleVehicleRequest(request: any): void
	{
		if (request === null || request === undefined) return;
		if (request.lobby !== this.lobby) return;
		if (request.type !== 'car') return;

		const key = request.key || request.vehicleKey || '';
		const vehicle = this.findPublishedVehicle(key);
		if (vehicle === null || vehicle === undefined) return;
		if (vehicle.entityType !== 2) return;	// shared car claiming

		const mode = request.mode || (request.wantsToDrive === false ? 'passenger' : 'driver');
		if (mode === 'driverReceived')
		{
			if (vehicle.userData.claimPending === true)
			{
				vehicle.userData.claimPending = false;
				const driverSeatName = request.seatName || '';
				if (driverSeatName !== '') this.releaseSeatRegistry(this.uid, key, driverSeatName, request.from || '');
				this.world.remove(vehicle);
			}
			return;
		}
		if (mode === 'release')
		{
			this.releaseRemoteSeatClaim(key, request.from || '', request.seatName || '');
			return;
		}
		if (vehicle.userData.claimPending === true) return;
		if (mode === 'passenger')
		{
			this.claimSharedSeat(request, key, vehicle, SeatType.Passenger);
			return;
		}

		// If a driver is already aboard or any passenger has a seat, never eject
		// occupants just to steal the vehicle. Fall back to a free shared seat.
		const driverSeatFree = this.findFreeSeat(vehicle, key, SeatType.Driver, false) !== null;
		if (!driverSeatFree || this.hasAnySharedOccupants(vehicle, key))
		{
			this.claimSharedSeat(request, key, vehicle, SeatType.Passenger);
			return;
		}

		vehicle.userData.claimPending = true;

		const px = vehicle.position.x, py = vehicle.position.y, pz = vehicle.position.z;
		const qx = vehicle.quaternion.x, qy = vehicle.quaternion.y, qz = vehicle.quaternion.z, qw = vehicle.quaternion.w;
		const spawnedBy = vehicle.userData.spawnedBy || this.uid;
		const originalKey = key;

		if (vehicle.controllingCharacter !== undefined && vehicle.controllingCharacter !== null)
		{
			vehicle.forceCharacterOut();
		}

		// Keep publishing until the claimant acks receipt (avoids vanish/reappear),
		// with a timeout fallback if the ack never arrives.
		const pendingVehicle = vehicle;
		window.setTimeout(() =>
		{
			if (pendingVehicle.userData !== undefined && pendingVehicle.userData.claimPending === true)
			{
				pendingVehicle.userData.claimPending = false;
				this.world.remove(pendingVehicle);
			}
		}, 15000);

		this.db.ref('vehicleTransfers/' + request.from).push({
			lobby: this.lobby,
			type: 'car',
			key: originalKey,
			vehicleModel: vehicle.userData.vehicleModel || 'car',
			x: px, y: py, z: pz,
			qx: qx, qy: qy, qz: qz, qw: qw,
			spawnedBy: spawnedBy,
			originalOwner: this.uid,
			at: Date.now(),
		});
	}

	private findFreeSeat(vehicle: any, key: string, preferredType: SeatType, allowFallback: boolean = true, requestedName: string = ''): { seat: VehicleSeat; name: string } | null
	{
		const seats: VehicleSeat[] = vehicle.seats || []; const claims = this.remoteSeatClaims[key] || {};
		const available: { seat: VehicleSeat; name: string }[] = [];
		for (let i = 0; i < seats.length; i++)
		{
			const seat = seats[i]; if (seat === null || seat === undefined) continue;
			if (seat.type !== SeatType.Driver && seat.type !== SeatType.Passenger) continue;
			if (seat.occupiedBy !== null && seat.occupiedBy !== undefined) continue;
			const name = vehicleSeatName(seat, i);
			if (claims[name] !== undefined && claims[name] !== null && claims[name] !== '') continue;
			available.push({ seat: seat, name: name });
		}
		if (available.length === 0) return null;
		if (requestedName !== '')
		{
			const requested = available.find((entry) => entry.name === requestedName); if (requested !== undefined) return requested;
		}
		const preferred = available.find((entry) => entry.seat.type === preferredType); if (preferred !== undefined) return preferred;
		return allowFallback ? available[0] : null;
	}

	private hasAnySharedOccupants(vehicle: any, key: string): boolean
	{
		const seats: VehicleSeat[] = vehicle.seats || [];
		for (const seat of seats)
		{
			if (seat !== null && seat !== undefined && seat.occupiedBy !== null && seat.occupiedBy !== undefined) return true;
		}
		const claims = this.remoteSeatClaims[key] || {};
		for (const name in claims)
		{
			if (claims.hasOwnProperty(name) && claims[name] !== undefined && claims[name] !== null && claims[name] !== '') return true;
		}
		return false;
	}

	private claimSharedSeat(request: any, key: string, vehicle: any, preferredType: SeatType): void
	{
		const from = request.from || '';
		if (from === '' || !this.enabled || this.db === null) return;

		const available = this.findFreeSeat(vehicle, key, preferredType, true, request.requestedSeat || request.seatName || '');
		if (available === null) return;

		// The realtime database arbitrates: only the transaction winner is transferred in.
		this.tryClaimSeat(this.uid, key, available.name, from).then((committed) =>
		{
			if (!committed) return;
			if (this.remoteSeatClaims[key] === undefined) this.remoteSeatClaims[key] = {};
			this.remoteSeatClaims[key][available.name] = from;

			const remoteKey = request.remoteKey || this.uid + '_' + key;
			this.db.ref('vehicleTransfers/' + from).push({
				lobby: this.lobby,
				type: 'seat',
				key: key,
				originalKey: key,
				remoteKey: remoteKey,
				ownerUid: this.uid,
				vehicleKey: key,
				vehicleModel: vehicle.userData?.vehicleModel || 'car',
				seatName: available.name,
				seatType: available.seat.type,
				originalOwner: this.uid,
				at: Date.now(),
			});
		});
	}

	private releaseRemoteSeatClaim(key: string, from: string, seatName: string): void
	{
		const claims = this.remoteSeatClaims[key];
		if (claims === undefined || claims === null) return;

		if (seatName !== '')
		{
			if (claims[seatName] === from || claims[seatName] === undefined) delete claims[seatName];
		}
		else
		{
			for (const name in claims)
			{
				if (claims.hasOwnProperty(name) && claims[name] === from) delete claims[name];
			}
		}
	}

	public releaseRemoteSeatClaimsForUid(uid: string): void
	{
		for (const key in this.remoteSeatClaims)
		{
			if (!this.remoteSeatClaims.hasOwnProperty(key)) continue;
			const claims = this.remoteSeatClaims[key];
			for (const name in claims)
			{
				if (claims.hasOwnProperty(name) && claims[name] === uid) delete claims[name];
			}
		}
	}

	public findRemoteCarCandidate(
		position: THREE.Vector3,
		maxDistance: number = 14,
		wantsToDrive: boolean = true
	): { ownerUid: string; vehicleKey: string; key: string; distance: number; seatName?: string; seatType?: SeatType } | null
	{
		let best: { ownerUid: string; vehicleKey: string; key: string; distance: number; seatName?: string; seatType?: SeatType } = null;
		const preferredType = wantsToDrive ? SeatType.Driver : SeatType.Passenger;
		const fallbackType = wantsToDrive ? SeatType.Passenger : SeatType.Driver;
		const pointWorldPosition = new THREE.Vector3();

		for (const key in this.remoteVehicles)
		{
			if (!this.remoteVehicles.hasOwnProperty(key)) continue;
			const meta = this.remoteVehicleMeta[key]; if (meta === undefined || meta.type !== 2) continue;
			const object = this.remoteVehicles[key];
			object.updateMatrixWorld(true);
			const occupiedSeats: string[] = Array.isArray(object.userData.occupiedSeats) ? object.userData.occupiedSeats : [];
			let bestOnVehicle: { seatName: string; seatType: SeatType; score: number } = null;

			const seatNames: string[] = [];
			object.traverse((child) =>
			{
				if (child.userData?.data === 'seat' && child.name !== '' && seatNames.indexOf(child.name) === -1) seatNames.push(child.name);
			});
			// Some remote models expose only seat_* names without extras; retain fallbacks.
			if (seatNames.length === 0)
			{
				let i = 1; while (i <= 8 && object.getObjectByName('seat_' + i) !== null) { seatNames.push('seat_' + i); i++; }
			}

			const registrySeats = this.seatRegistry[meta.ownerUid]?.[meta.vehicleKey] || {};
			for (const seatName of seatNames)
			{
				const seatPointObject = object.getObjectByName(seatName); if (seatPointObject === null || seatPointObject === undefined) continue;
				if (occupiedSeats.indexOf(seatName) !== -1) continue;
				const registryHolder = registrySeats[seatName];
				if (registryHolder !== undefined && registryHolder !== null && registryHolder !== '' && registryHolder !== this.uid) continue;
				if (this.pendingSeatClaims[meta.ownerUid + '_' + meta.vehicleKey + '_' + seatName] === true) continue;
				const type = seatPointObject.userData?.seat_type === SeatType.Driver ? SeatType.Driver : SeatType.Passenger;
				const rawEntryNames = (seatPointObject.userData?.entry_points || '').toString().split(';').filter((name: string) => name.length > 0);
				const match = seatName.match(/(\d+)$/);
				if (rawEntryNames.length === 0 && match !== null) rawEntryNames.push('entrance_' + match[1]);
				const entryPoints: THREE.Object3D[] = [];
				for (const name of rawEntryNames)
				{
					const point = object.getObjectByName(name); if (point !== null && point !== undefined) entryPoints.push(point);
				}
				if (entryPoints.length === 0) entryPoints.push(seatPointObject);

				for (const point of entryPoints)
				{
					point.getWorldPosition(pointWorldPosition); // read transformed world-space door location
					if (!isFinite(pointWorldPosition.x) || !isFinite(pointWorldPosition.y) || !isFinite(pointWorldPosition.z)) continue;
					const horizontalDistance = Math.sqrt((pointWorldPosition.x - position.x) * (pointWorldPosition.x - position.x) + (pointWorldPosition.z - position.z) * (pointWorldPosition.z - position.z));
					const totalDistance = pointWorldPosition.distanceTo(position); if (totalDistance > maxDistance) continue;
					const typePenalty = type === preferredType ? 0 : type === fallbackType ? .6 : 1;
					const score = horizontalDistance + totalDistance * .08 + typePenalty;
					if (bestOnVehicle === null || score < bestOnVehicle.score) bestOnVehicle = { seatName: seatName, seatType: type, score: score };
				}
			}

			if (bestOnVehicle !== null)
			{
				const candidate = {
					ownerUid: meta.ownerUid,
					vehicleKey: meta.vehicleKey,
					key: key,
					distance: bestOnVehicle.score,
					seatName: bestOnVehicle.seatName,
					seatType: bestOnVehicle.seatType,
				};
				if (best === null || candidate.distance < best.distance) best = candidate;
			}
		}

		return best;
	}

	public requestRemoteVehicleToEnter(position: THREE.Vector3, wantsToDrive: boolean = true): boolean
	{
		if (!this.enabled || !this.lobby || !this.isSignedIn()) return false;

		const candidate = this.findRemoteCarCandidate(position, 14, wantsToDrive);
		if (candidate === null) return false;

		const seatName = candidate.seatName || '';
		if (seatName === '')
		{
			this.db.ref('vehicleRequests/' + candidate.ownerUid).push({
				from: this.uid,
				username: this.username,
				lobby: this.lobby,
				type: 'car',
				mode: wantsToDrive ? 'driver' : 'passenger',
				key: candidate.vehicleKey,
				remoteKey: candidate.key,
				at: Date.now(),
			});
			this.notice('Requesting ' + candidate.key + '...');
			return true;
		}

		const pendingKey = candidate.ownerUid + '_' + candidate.vehicleKey + '_' + seatName;
		if (this.pendingSeatClaims[pendingKey] === true) return true;
		this.pendingSeatClaims[pendingKey] = true;
		this.notice('Claiming seat...');

		this.tryClaimSeat(candidate.ownerUid, candidate.vehicleKey, seatName, this.uid).then((committed) =>
		{
			delete this.pendingSeatClaims[pendingKey];
			if (!committed)
			{
				this.notice('Seat was just taken.');
				return;
			}

			if (candidate.seatType === SeatType.Driver)
			{
				// Server granted the driver seat: owner transfers the real vehicle.
				this.db.ref('vehicleRequests/' + candidate.ownerUid).push({
					from: this.uid,
					username: this.username,
					lobby: this.lobby,
					type: 'car',
					mode: 'driver',
					key: candidate.vehicleKey,
					remoteKey: candidate.key,
					requestedSeat: seatName,
					requestedSeatType: candidate.seatType,
					at: Date.now(),
				});
				this.notice('Requesting ' + candidate.key + '...');
				return;
			}

			// Passenger: seat already arbitrated by the server; enter directly
			// into the rendered remote vehicle without an owner round-trip.
			this.receiveSeatClaim({
				lobby: this.lobby,
				type: 'seat',
				key: candidate.vehicleKey,
				originalKey: candidate.vehicleKey,
				remoteKey: candidate.key,
				ownerUid: candidate.ownerUid,
				vehicleKey: candidate.vehicleKey,
				seatName: seatName,
				seatType: candidate.seatType,
				originalOwner: candidate.ownerUid,
			});
		}).catch(() => { delete this.pendingSeatClaims[pendingKey]; });

		return true;
	}

	public releaseRemoteVehicleSeat(claim: { ownerUid: string; vehicleKey: string; key?: string; seatName: string }): void
	{
		if (!this.enabled || !this.lobby || !this.isSignedIn() || claim === null || claim === undefined) return;
		const ownerUid = claim.ownerUid || '';
		if (ownerUid === '') return;
		const key = claim.vehicleKey || claim.key || '';
		if (key === '') return;

		if (claim.seatName !== '') this.releaseSeatRegistry(ownerUid, key, claim.seatName, this.uid);
		this.db.ref('vehicleRequests/' + ownerUid).push({
			from: this.uid,
			lobby: this.lobby,
			type: 'car',
			mode: 'release',
			key: key,
			seatName: claim.seatName || '',
			at: Date.now(),
		});
	}

	private receiveSeatClaim(claim: any): void
	{
		if (claim === null || claim === undefined) return;
		if (claim.lobby !== this.lobby || claim.type !== 'seat') return;

		const ownerUid = claim.ownerUid || claim.originalOwner || '';
		const vehicleKey = claim.vehicleKey || claim.key || '';
		const seatName = claim.seatName || '';
		const remoteKey = claim.remoteKey || ownerUid + '_' + vehicleKey;
		const releaseClaim = () =>
		{
			if (ownerUid !== '' && vehicleKey !== '' && seatName !== '')
			{
				this.releaseRemoteVehicleSeat({ ownerUid: ownerUid, vehicleKey: vehicleKey, seatName: seatName });
			}
		};

		const character = this.getLocalCharacter();
		if (character === null || ownerUid === '' || vehicleKey === '' || seatName === '') { releaseClaim(); return; }
		if (character.occupyingSeat !== null && character.occupyingSeat !== undefined) { releaseClaim(); return; }
		if (character.vehicleEntryInstance !== null && character.vehicleEntryInstance !== undefined) { releaseClaim(); return; }

		const remoteVehicle = this.remoteVehicles[remoteKey];
		if (remoteVehicle === undefined || remoteVehicle === null) { releaseClaim(); return; }
		const seatPointObject = remoteVehicle.getObjectByName(seatName);
		if (seatPointObject === undefined || seatPointObject === null) { releaseClaim(); return; }

		remoteVehicle.updateMatrixWorld(true);
		const rawEntryNames = (seatPointObject.userData.entry_points || '').toString().split(';').filter((name: string) => name.length > 0);
		const match = seatName.match(/(\d+)$/);
		if (rawEntryNames.length === 0 && match !== null) rawEntryNames.push('entrance_' + match[1]);
		let entryPoints: THREE.Object3D[] = [];
		for (const name of rawEntryNames)
		{
			const point = remoteVehicle.getObjectByName(name);
			if (point !== null && point !== undefined) entryPoints.push(point);
		}
		if (entryPoints.length === 0) entryPoints.push(seatPointObject);

		const characterWorldPosition = new THREE.Vector3();
		character.getWorldPosition(characterWorldPosition);
		const pointWorldPosition = new THREE.Vector3();
		entryPoints = entryPoints.sort((a: THREE.Object3D, b: THREE.Object3D) =>
		{
			a.getWorldPosition(pointWorldPosition); const aDistance = pointWorldPosition.distanceTo(characterWorldPosition);
			b.getWorldPosition(pointWorldPosition); const bDistance = pointWorldPosition.distanceTo(characterWorldPosition);
			return aDistance - bDistance;
		});

		const seat: VehicleSeat = Object.create(VehicleSeat.prototype);
		seat.vehicle = remoteVehicle as any;
		seat.seatPointObject = seatPointObject;
		seat.type = claim.seatType === SeatType.Driver ? SeatType.Driver : SeatType.Passenger;
		seat.entryPoints = entryPoints;
		seat.connectedSeats = [];
		seat.door = undefined;
		seat.occupiedBy = null;
		seat.remoteClaim = { ownerUid: ownerUid, vehicleKey: vehicleKey, seatName: seatName };

		(remoteVehicle as any).entityType = 2; // EntityType.Car
		const vehicleEntryInstance = new VehicleEntryInstance(character);
		vehicleEntryInstance.targetSeat = seat;
		vehicleEntryInstance.entryPoint = entryPoints[0];
		vehicleEntryInstance.wantsToDrive = seat.type === SeatType.Driver;
		character.triggerAction('up', true);
		character.vehicleEntryInstance = vehicleEntryInstance;
	}

	private receiveTransferredCar(transfer: any): void
	{
		if (transfer === null || transfer === undefined) return;
		if (transfer.lobby !== this.lobby) return;
		if (transfer.type === 'seat') { this.receiveSeatClaim(transfer); return; }
		if (transfer.type !== 'car') return;

		const vehicleModel = normalizeVehicleModel(transfer.vehicleModel);
		remoteLoader.load('build/assets/' + vehicleModel + '.glb', (gltf: any) =>
		{
			const car = createSharedVehicle(vehicleModel, gltf);
			car.spawnPoint = null;
			car.userData.spawnedBy = transfer.spawnedBy || transfer.originalOwner || this.uid;
			car.userData.transferredSharedVehicle = true;
			car.userData.claimedBy = this.uid;
			car.userData.originalKey = transfer.key;
			car.userData.vehicleModel = vehicleModel;

			const px = finiteNumber(transfer.x), py = finiteNumber(transfer.y), pz = finiteNumber(transfer.z);
			const qx = finiteNumber(transfer.qx), qy = finiteNumber(transfer.qy), qz = finiteNumber(transfer.qz);
			const qw = transfer.qw === undefined ? 1 : finiteNumber(transfer.qw, 1);

			car.setPosition(px, py, pz);
			car.collision.quaternion.set(qx, qy, qz, qw);
			(car.collision as any).previousQuaternion.copy(car.collision.quaternion);
			car.collision.interpolatedQuaternion.copy(car.collision.quaternion);
			(car.collision as any).initQuaternion.copy(car.collision.quaternion);
			car.collision.velocity.setZero();
			car.collision.angularVelocity.setZero();

			const cannonPos = new CANNON.Vec3(px, py, pz);
			car.collision.position.copy(cannonPos);
			(car.collision as any).previousPosition.copy(cannonPos);
			car.collision.interpolatedPosition.copy(cannonPos);
			car.collision.wakeUp();

			this.world.add(car);
			this.world.applyPlayerVehicleCollisions(this.world.params.Player_Vehicle_Collisions !== false);

			const character = this.getLocalCharacter();
			if (character !== null)
			{
				const driverSeat = car.seats.find((seat) => seat.type === SeatType.Driver) || car.seats[0];
				if (driverSeat !== undefined)
				{
					character.teleportToVehicle(car, driverSeat);
					character.takeControl();
				}
			}

			// Ack receipt so the previous owner removes its copy now (not before).
			const originalOwner = transfer.originalOwner || '';
			if (originalOwner !== '' && originalOwner !== this.uid && this.db !== null)
			{
				const ackSeatName = car.seats.find((seat) => seat.type === SeatType.Driver)?.seatPointObject?.name || '';
				this.db.ref('vehicleRequests/' + originalOwner).push({
					from: this.uid,
					lobby: this.lobby,
					type: 'car',
					mode: 'driverReceived',
					key: transfer.key,
					seatName: ackSeatName,
					at: Date.now(),
				});
			}
		});
	}

	private trackSend(promise: Promise<void>): void
	{
		const started = (performance || Date).now();
		promise.then(() => {
			this.sendMs = (performance || Date).now() - started;
			this.pingMs = this.sendMs + this.recvMs;
		}).catch(() => {
			this.sendMs = -1;
		});
	}

	private noteReceive(seen: number): void
	{
		if (typeof seen !== 'number' || !isFinite(seen) || seen <= 0) return;
		const serverNow = Date.now() + this.serverTimeOffset;
		this.recvMs = Math.max(0, serverNow - seen);
		this.pingMs = this.sendMs + this.recvMs;
	}

	public getNetworkMetrics(): { sendMs: number; recvMs: number; pingMs: number; inMultiplayer: boolean }
	{
		return { sendMs: this.sendMs, recvMs: this.recvMs, pingMs: this.pingMs, inMultiplayer: this.inMultiplayer };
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
			// Leaving the scenario vacates any server-registered remote seat.
			const localCharacter: any = scope.getLocalCharacter();
			const remoteClaim = localCharacter?.occupyingSeat?.remoteClaim;
			if (remoteClaim !== undefined && remoteClaim !== null) scope.releaseRemoteVehicleSeat(remoteClaim);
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
		ref.on('child_removed', () => {
			for (const handler of this.onChatCleared) handler();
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

function makeRemoteVehicle(name: string, vehicleType: number, key: string, vehicleModel: string = 'car'): THREE.Object3D
{
	const object = new THREE.Group();
	object.name = 'RemoteVehicle_' + name;
	object.userData.noLOD = true;

	let asset = 'car';
	if (vehicleType === 1) asset = 'airplane';
	else if (vehicleType === 3) asset = 'heli';
	else if (vehicleType === 2) asset = normalizeVehicleModel(vehicleModel);

	remoteLoader.load('build/assets/' + asset + '.glb', (gltf: any) =>
	{
		const scene = gltf.scene.clone(true);
		const wheels: THREE.Object3D[] = [];
		scene.traverse((child: any) =>
		{
			if (child.isMesh)
			{
				child.castShadow = true;
				child.receiveShadow = true;
			}
			if (child.userData !== undefined && (child.userData.data === 'collision' || child.userData.data === 'navmesh')) child.visible = false;
			if (child.userData !== undefined && child.userData.data === 'wheel') wheels.push(child);
		});
		object.add(scene);
		object.userData.remoteWheels = wheels;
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
	private modelRoot: THREE.Object3D = null;

	private targetPosition: THREE.Vector3 = new THREE.Vector3();
	private targetRotationY: number = 0;
	private poseInitialized: boolean = false;
	private attachedToSeat: boolean = false;

	constructor(name: string)
	{
		this.username = name;
		this.object = new THREE.Group();
		this.object.name = 'RemotePlayer_' + name;
		this.object.userData.noLOD = true;

		// Animation clips reset the glTF root's position every frame. Keep the
		// grounding offset on a separate container that animation cannot touch.
		this.modelRoot = new THREE.Group();
		this.modelRoot.position.y = -0.56;
		this.object.add(this.modelRoot);

		remoteLoader.load('build/assets/boxman.glb', (gltf: any) =>
		{
			if (this.disposed) return;

			const scene = SkeletonUtils.clone(gltf.scene) as THREE.Object3D;
			scene.traverse((child: any) =>
			{
				if (child.isMesh)
				{
					child.castShadow = true;
					child.receiveShadow = true;
				}
			});
			applyPlayerTexture(scene);

			this.modelRoot.add(scene);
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
		this.inVehicle = inVehicle;
		this.object.visible = true;
	}

	public attachToSeat(vehicleRoot: THREE.Object3D, seatPointObject: THREE.Object3D): void
	{
		vehicleRoot.updateMatrixWorld(true);
		let localPosition: THREE.Vector3;
		let localQuaternion: THREE.Quaternion;
		if (seatPointObject.parent === vehicleRoot)
		{
			// Original local `EnteringVehicle` uses seat-local transforms.
			localPosition = seatPointObject.position.clone();
			localQuaternion = seatPointObject.quaternion.clone();
		}
		else
		{
			const seatWorldPosition = new THREE.Vector3();
			const seatWorldQuaternion = new THREE.Quaternion();
			seatPointObject.updateMatrix(); seatPointObject.updateMatrixWorld(true);
			seatPointObject.getWorldPosition(seatWorldPosition); seatPointObject.getWorldQuaternion(seatWorldQuaternion);
			localPosition = vehicleRoot.worldToLocal(seatWorldPosition.clone());
			const vehicleWorldQuaternion = new THREE.Quaternion();
			vehicleRoot.getWorldQuaternion(vehicleWorldQuaternion);
			localQuaternion = vehicleWorldQuaternion.clone().inverse().multiply(seatWorldQuaternion);
		}

		vehicleRoot.attach(this.object);
		this.object.position.copy(localPosition); this.object.position.y += .6;	// match local EnteringVehicle seat offset
		this.object.quaternion.copy(localQuaternion);
		this.object.visible = true;
		this.attachedToSeat = true;
		this.poseInitialized = true;
	}

	public detachFromVehicle(sceneRoot: THREE.Object3D, position: THREE.Vector3, rotationY: number): void
	{
		if (this.attachedToSeat) sceneRoot.attach(this.object);
		this.attachedToSeat = false;
		this.object.position.copy(position);
		this.object.rotation.set(0, rotationY, 0);
		this.object.visible = true;
		this.poseInitialized = true;
		this.targetPosition.copy(position);
		this.targetRotationY = rotationY;
	}

	public setTargetPose(position: THREE.Vector3, rotationY: number): void
	{
		if (this.attachedToSeat) return;
		if (!this.poseInitialized)
		{
			this.object.position.copy(position);
			this.object.rotation.y = rotationY;
			this.poseInitialized = true;
		}
		this.targetPosition.copy(position);
		this.targetRotationY = rotationY;
	}

	public update(timeStep: number): void
	{
		if (this.mixer !== null) this.mixer.update(timeStep);

		if (this.attachedToSeat) return;
		if (this.poseInitialized)
		{
			if (this.object.position.distanceTo(this.targetPosition) > 2)
			{
				this.object.position.copy(this.targetPosition);
				this.object.rotation.y = this.targetRotationY;
			}
			else
			{
				const t = 1 - Math.exp(-Math.max(0, timeStep) * 32);
				this.object.position.lerp(this.targetPosition, t);
				this.object.rotation.y = lerpAngle(this.object.rotation.y, this.targetRotationY, t);
			}
		}
	}

	public setupMaterials(callback: (material: THREE.Material) => void): void
	{
		this.object.traverse((child) => {
			const mesh = child as THREE.Mesh;
			if (!mesh.isMesh || mesh.material === undefined || mesh.material === null) return;
			if (Array.isArray(mesh.material)) mesh.material.forEach(callback); else callback(mesh.material);
		});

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

function lerpAngle(a: number, b: number, t: number): number
{
	const twoPi = Math.PI * 2;
	let delta = (b - a) % twoPi;
	if (delta > Math.PI) delta -= twoPi;
	if (delta < -Math.PI) delta += twoPi;
	return a + delta * t;
}

function getPublishedWheels(vehicle: any): any[]
{
	if (vehicle === null || vehicle === undefined || !Array.isArray(vehicle.wheels)) return [];

	const vehiclePosition = vehicle.position.clone();
	const vehicleQuaternion = vehicle.quaternion.clone();
	const inverseVehicleQuaternion = vehicleQuaternion.clone().inverse();

	return vehicle.wheels.map((wheel: any, index: number) => {
		const wheelObject = wheel.wheelObject;
		if (wheelObject === undefined || wheelObject === null)
		{
			return { name: '', index: index, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
		}

		const localPosition = wheelObject.position.clone().sub(vehiclePosition).applyQuaternion(inverseVehicleQuaternion);
		const localQuaternion = inverseVehicleQuaternion.clone().multiply(wheelObject.quaternion);

		return {
			name: wheelObject.name || '',
			index: index,
			x: localPosition.x,
			y: localPosition.y,
			z: localPosition.z,
			qx: localQuaternion.x,
			qy: localQuaternion.y,
			qz: localQuaternion.z,
			qw: localQuaternion.w,
		};
	});
}


function syncRemoteWheels(vehicleObject: THREE.Object3D, wheels: any[]): void
{
	if (!Array.isArray(wheels) || wheels.length === 0) return;

	const remoteWheels = (vehicleObject.userData.remoteWheels || []) as THREE.Object3D[];
	for (let i = 0; i < wheels.length; i++)
	{
		const wheelData = wheels[i];
		if (wheelData === null || wheelData === undefined) continue;

		let target: THREE.Object3D = remoteWheels[i];
		if (wheelData.name)
		{
			for (const wheel of remoteWheels)
			{
				if (wheel.name === wheelData.name) { target = wheel; break; }
			}
		}
		if (target === undefined || target === null) continue;

		target.position.set(finiteNumber(wheelData.x), finiteNumber(wheelData.y), finiteNumber(wheelData.z));
		const qx = finiteNumber(wheelData.qx), qy = finiteNumber(wheelData.qy), qz = finiteNumber(wheelData.qz);
		const qw = wheelData.qw === undefined ? 1 : finiteNumber(wheelData.qw, 1);
		const lengthSq = qx * qx + qy * qy + qz * qz + qw * qw;
		if (isFinite(lengthSq) && lengthSq > 0.000001) target.quaternion.set(qx, qy, qz, qw).normalize();
		else target.quaternion.set(0, 0, 0, 1);
	}
}
