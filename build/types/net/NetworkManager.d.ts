import firebase from 'firebase/app';
import 'firebase/database';
import * as THREE from 'three';
import { World } from '../world/World';
import { SeatType } from '../enums/SeatType';
import { VoiceChat } from './VoiceChat';
import { ChatMessage, ChatChannel } from './types';
import { VehicleSeat } from '../vehicles/VehicleSeat';
export declare const LOBBY_NAMES: string[];
export declare const MULTIPLAYER_SCENARIOS: string[];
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
/**
 * Guest multiplayer. No passwords, no Firebase Auth.
 * Identity is a username + a locally generated uid, written to RTDB.
 */
export declare class NetworkManager {
    world: World;
    enabled: boolean;
    user: any;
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
    onChatCleared: Array<() => void>;
    onAdminData: Array<(users: AdminUserRow[]) => void>;
    onNotice: Array<(message: string) => void>;
    updateOrder: number;
    sendMs: number;
    recvMs: number;
    pingMs: number;
    private app;
    private db;
    private presenceRef;
    private lobbyMemberRef;
    private playerRef;
    private playersRef;
    private vehicleRef;
    private vehicleRequestsRef;
    private vehicleTransfersRef;
    private vehicleSeatsRef;
    private vehiclesRef;
    private moderationListener;
    private lobbyCounts;
    private originalLaunchScenario;
    private remotePlayers;
    private remoteVehicles;
    private remotePlayerBodies;
    private remoteVehicleBodies;
    private remoteVehicleMeta;
    private remoteSeatClaims;
    private seatRegistry;
    private pendingSeatClaims;
    private playerSyncTimer;
    private publishedVehicleKeys;
    private publishedSpawnCount;
    private serverTimeOffset;
    private lastPlayerPacket;
    private lastPlayerSentAt;
    private lastVehicleSent;
    /** Game seconds per wall-clock second at the sender (slow-motion or low fps), for consistent velocities. */
    private timeRatio;
    private ratioWall;
    private ratioGame;
    private remoteWheelSpin;
    constructor(world: World);
    setUserName(name: string): Promise<void>;
    signUp(name: string, password?: string): Promise<void>;
    logIn(name: string, password?: string): Promise<void>;
    logOut(): Promise<void>;
    isSignedIn(): boolean;
    private loadGuest;
    private saveGuest;
    private createUid;
    private validateUserName;
    private applyIdentity;
    private emitAuth;
    joinLobby(lobby: string): void;
    leaveLobby(): void;
    update(timeStep: number): void;
    /** Steering and suspension from packets, wheel spin from the rendered speed (spin can't be sent at 20 Hz without aliasing). */
    private animateRemoteWheels;
    /** Remote players in the current lobby, nearest first. */
    getRemotePlayerList(): {
        uid: string;
        username: string;
        distance: number;
        inVehicle: boolean;
    }[];
    /** Put the local player (on foot) next to another player. */
    teleportToPlayer(uid: string): boolean;
    getLobbyCounts(): {
        [lobby: string]: number;
    };
    private listenLobbies;
    private playerVehicleCollisionsEnabled;
    applyRemoteCollisionFilter(enabled: boolean): void;
    /** Teleported kinematic proxies must stay awake with fresh AABBs/interpolation. */
    private syncRemoteBodyPose;
    private publishPlayer;
    /** Game time per wall time since the last call, smoothed (1 at full speed). */
    private updateTimeRatio;
    /** True when another player holds this seat of one of our vehicles (they sit in it on their screen). */
    isSeatClaimedRemotely(vehicle: any, seat: VehicleSeat): boolean;
    private getLocalCharacter;
    private publishVehicles;
    private listenRemoteVehicles;
    private syncRemoteVehicleContainer;
    private removeRemoteVehiclesForUid;
    private removeRemoteVehicle;
    private uidFromVehicle;
    private syncRemoteVehicle;
    private listenRemotePlayers;
    private syncRemotePlayer;
    private findPublishedVehicle;
    private seatRegistryRef;
    /** Server-arbitrated claim: exactly one holder wins per seat, even on simultaneous requests. */
    private tryClaimSeat;
    private releaseSeatRegistry;
    private handleVehicleRequest;
    private findFreeSeat;
    private hasAnySharedOccupants;
    private claimSharedSeat;
    private releaseRemoteSeatClaim;
    releaseRemoteSeatClaimsForUid(uid: string): void;
    findRemoteCarCandidate(position: THREE.Vector3, maxDistance?: number, wantsToDrive?: boolean): {
        ownerUid: string;
        vehicleKey: string;
        key: string;
        distance: number;
        seatName?: string;
        seatType?: SeatType;
    } | null;
    requestRemoteVehicleToEnter(position: THREE.Vector3, wantsToDrive?: boolean): boolean;
    releaseRemoteVehicleSeat(claim: {
        ownerUid: string;
        vehicleKey: string;
        key?: string;
        seatName: string;
    }): void;
    private receiveSeatClaim;
    private receiveTransferredCar;
    private trackSend;
    private noteReceive;
    getNetworkMetrics(): {
        sendMs: number;
        recvMs: number;
        pingMs: number;
        inMultiplayer: boolean;
    };
    private installScenarioRestriction;
    sendChat(text: string, channel: ChatChannel, radius: number): void;
    listenChat(): void;
    getAdminData(): Promise<AdminUserRow[]>;
    kick(uid: string): void;
    ban(uid: string): void;
    getDatabase(): firebase.database.Database;
    getAuth(): any;
    notice(message: string): void;
}
