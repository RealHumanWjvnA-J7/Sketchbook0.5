import firebase from 'firebase/app';
import 'firebase/auth';
import 'firebase/database';
import 'firebase/firestore';
import { World } from '../world/World';
import { VoiceChat } from './VoiceChat';
import { ChatMessage, ChatChannel } from './types';
export declare const LOBBY_NAMES: string[];
export declare const MULTIPLAYER_SCENARIOS: string[];
export interface PresenceEntry {
    uid: string;
    username: string;
    lobby: string;
    online: boolean;
}
export interface AdminUserRow {
    uid: string;
    username: string;
    online: boolean;
    lobby: string;
    banned: boolean;
}
export interface ModerationCommand {
    type: 'kick' | 'ban';
    uid: string;
    by: string;
    at: number;
}
export declare class NetworkManager {
    world: World;
    enabled: boolean;
    user: firebase.User;
    username: string;
    uid: string;
    isAdmin: boolean;
    lobby: string;
    inMultiplayer: boolean;
    voice: VoiceChat;
    onAuthChanged: Array<() => void>;
    onLobbiesChanged: Array<(counts: {
        [lobby: string]: number;
    }) => void>;
    onChatMessage: Array<(message: ChatMessage) => void>;
    onAdminData: Array<(users: AdminUserRow[]) => void>;
    onNotice: Array<(message: string) => void>;
    private app;
    private db;
    private firestore;
    private auth;
    private presenceRef;
    private lobbyMemberRef;
    private lobbyCounts;
    private originalLaunchScenario;
    private moderationListener;
    constructor(world: World);
    signUp(userName: string, password: string): Promise<void>;
    logIn(userName: string, password: string): Promise<void>;
    logOut(): Promise<void>;
    isSignedIn(): boolean;
    private emailForName;
    private validateUserName;
    private handleAuth;
    private emitAuth;
    joinLobby(lobby: string): void;
    leaveLobby(): void;
    getLobbyCounts(): {
        [lobby: string]: number;
    };
    private listenLobbies;
    private installScenarioRestriction;
    sendChat(text: string, channel: ChatChannel, radius: number): void;
    listenChat(): void;
    getAdminData(): Promise<AdminUserRow[]>;
    kick(uid: string): void;
    ban(uid: string): void;
    getDatabase(): firebase.database.Database;
    getAuth(): firebase.auth.Auth;
    notice(message: string): void;
}
