import firebase from 'firebase/app';
import 'firebase/auth';
import 'firebase/database';
import 'firebase/firestore';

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

export interface PresenceEntry
{
	uid: string;
	username: string;
	lobby: string;
	online: boolean;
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

export class NetworkManager
{
	public world: World;
	public enabled: boolean = false;
	public user: firebase.User = null;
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
	private firestore: firebase.firestore.Firestore = null;
	private auth: firebase.auth.Auth = null;
	private presenceRef: firebase.database.Reference = null;
	private lobbyMemberRef: firebase.database.Reference = null;
	private lobbyCounts: { [lobby: string]: number } = {};
	private originalLaunchScenario: (scenarioID: string, loadingManager?: any) => void;
	private moderationListener: firebase.database.Reference = null;

	constructor(world: World)
	{
		this.world = world;
		this.voice = new VoiceChat(this);

		for (const lobby of LOBBY_NAMES) this.lobbyCounts[lobby] = 0;

		if (!firebaseConfigured())
		{
			this.notice('Firebase web config is not filled in. Singleplayer works; online features are offline.');
			this.installScenarioRestriction();
			return;
		}

		try
		{
			this.app = firebase.apps.length > 0 ? firebase.app() : firebase.initializeApp(firebaseConfig);
			this.auth = this.app.auth();
			this.db = this.app.database();
			this.firestore = this.app.firestore();
			this.enabled = true;
		}
		catch (error)
		{
			console.error('Firebase init failed', error);
			this.notice('Firebase failed to initialize. Singleplayer still works.');
			this.installScenarioRestriction();
			return;
		}

		this.auth.onAuthStateChanged((user) => { this.handleAuth(user); });
		this.listenLobbies();
		this.installScenarioRestriction();
	}

	// ------------------------------------------------------------------
	// Auth
	// ------------------------------------------------------------------

	public signUp(userName: string, password: string): Promise<void>
	{
		const name = userName.trim();
		if (!this.validateUserName(name)) return Promise.reject(new Error('User Name must be 3–24 characters: letters, numbers, _, . or -'));
		if (!password || password.length < 6) return Promise.reject(new Error('Password must be at least 6 characters'));
		if (!this.enabled) return Promise.reject(new Error('Firebase is offline'));

		const email = this.emailForName(name);

		return this.auth.createUserWithEmailAndPassword(email, password).then(async (credential) => {
			const user = credential.user;
			const uid = user.uid;
			const lowerName = name.toLowerCase();

			const taken = await this.firestore.collection('usernames').doc(lowerName).get();
			if (taken.exists && taken.data().uid !== uid)
			{
				await user.delete();
				throw new Error('That User Name is taken');
			}

			const batch = this.firestore.batch();
			batch.set(this.firestore.collection('usernames').doc(lowerName), { uid: uid, name: name });
			batch.set(this.firestore.collection('users').doc(uid), {
				username: name,
				createdAt: firebase.firestore.FieldValue.serverTimestamp(),
				banned: false,
			});
			await batch.commit();

			await user.updateProfile({ displayName: name });
			this.notice('Account created. Signed in as ' + name + '.');
		});
	}

	public logIn(userName: string, password: string): Promise<void>
	{
		const name = userName.trim();
		if (!name) return Promise.reject(new Error('Enter a User Name'));
		if (!this.enabled) return Promise.reject(new Error('Firebase is offline'));
		return this.auth.signInWithEmailAndPassword(this.emailForName(name), password).then(() => {});
	}

	public logOut(): Promise<void>
	{
		if (!this.enabled) return Promise.resolve();
		this.leaveLobby();
		return this.auth.signOut();
	}

	public isSignedIn(): boolean { return this.user !== null; }

	private emailForName(name: string): string
	{
		if (name.indexOf('@') !== -1) return name.toLowerCase();
		return name.toLowerCase() + '@sketchbook.local';
	}

	private validateUserName(name: string): boolean
	{
		return /^[A-Za-z0-9_.-]{3,24}$/.test(name);
	}

	private handleAuth(user: firebase.User): void
	{
		this.user = user;
		this.uid = user ? user.uid : '';
		this.username = user ? (user.displayName || user.email || user.uid) : '';
		this.isAdmin = false;

		if (this.presenceRef !== null)
		{
			this.presenceRef.onDisconnect().cancel();
			this.presenceRef.remove();
			this.presenceRef = null;
		}
		if (this.moderationListener !== null)
		{
			this.moderationListener.off();
			this.moderationListener = null;
		}

		if (user)
		{
			this.presenceRef = this.db.ref('presence/' + user.uid);
			this.presenceRef.onDisconnect().remove();
			this.presenceRef.set({
				username: this.username,
				lobby: this.lobby || '',
				online: true,
				lastSeen: firebase.database.ServerValue.TIMESTAMP,
			});

			this.moderationListener = this.db.ref('moderation/' + user.uid);
			this.moderationListener.on('value', (snap) => {
				const command = snap.val() as ModerationCommand;
				if (command === null) return;
				this.notice((command.type === 'ban' ? 'Banned' : 'Kicked') + ' by ' + command.by);
				this.leaveLobby();
				if (command.type === 'ban') this.logOut();
				this.db.ref('moderation/' + this.uid).remove();
			});

			this.firestore.collection('users').doc(user.uid).get().then((doc) => {
				const data = doc.data();
				if (data && data.username) this.username = data.username;
			}).catch(() => { /* ignore */ });

			this.db.ref('admins/' + user.uid + '/admin').once('value').then((snap) => {
				this.isAdmin = snap.val() === true;
				if (this.username.toLowerCase() === 'realhumanname' && !this.isAdmin)
				{
					this.notice('Admin name found, but admins/' + user.uid + '/admin is not true in Firebase. Admin panel stays locked.');
				}
				this.emitAuth();
			}).catch(() => { this.emitAuth(); });
		}
		else
		{
			this.emitAuth();
		}
	}

	private emitAuth(): void
	{
		for (const handler of this.onAuthChanged) handler();
	}

	// ------------------------------------------------------------------
	// Lobbies
	// ------------------------------------------------------------------

	public joinLobby(lobby: string): void
	{
		if (!this.enabled || !this.user) { this.notice('Sign in to play multiplayer'); return; }
		if (LOBBY_NAMES.indexOf(lobby) === -1) return;

		this.leaveLobby();
		this.lobby = lobby;
		this.inMultiplayer = true;
		this.lobbyMemberRef = this.db.ref('lobbies/' + lobby + '/members/' + this.uid);
		this.lobbyMemberRef.onDisconnect().remove();
		this.lobbyMemberRef.set({
			username: this.username,
			joined: firebase.database.ServerValue.TIMESTAMP,
		});
		if (this.presenceRef !== null) this.presenceRef.update({ lobby: lobby });
		this.voice.start();
		this.notice('Joined ' + lobby + '.');
	}

	public leaveLobby(): void
	{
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
		if (!this.enabled || !this.user || !this.lobby) return;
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
	// Admin
	// ------------------------------------------------------------------

	public getAdminData(): Promise<AdminUserRow[]>
	{
		if (!this.enabled || !this.isAdmin) return Promise.resolve([]);

		const presencePromise = new Promise<{ [uid: string]: PresenceEntry }>((resolve) => {
			this.db.ref('presence').once('value').then((snap) => resolve(snap.val() || {}));
		});
		const usersPromise = this.firestore.collection('users').get();
		const bansPromise = new Promise<{ [uid: string]: boolean }>((resolve) => {
			this.db.ref('bans').once('value').then((snap) => resolve(snap.val() || {}));
		});

		return Promise.all([presencePromise, usersPromise, bansPromise]).then(([presence, users, bans]) => {
			const rows: AdminUserRow[] = [];
			users.forEach((doc) => {
				const data = doc.data();
				const p = presence[doc.id];
				rows.push({
					uid: doc.id,
					username: data.username || doc.id,
					online: !!(p && p.online),
					lobby: p && p.lobby ? p.lobby : '—',
					banned: bans[doc.id] === true,
				});
			});
			return rows;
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
		this.db.ref('bans/' + uid).set(true);
	}

	// ------------------------------------------------------------------
	// Helpers
	// ------------------------------------------------------------------

	public getDatabase(): firebase.database.Database { return this.db; }
	public getAuth(): firebase.auth.Auth { return this.auth; }

	public notice(message: string): void
	{
		for (const handler of this.onNotice) handler(message);
		this.world.console?.addMessage(message);
	}
}
