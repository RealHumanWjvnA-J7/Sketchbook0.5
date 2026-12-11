import 'firebase/database';
import { NetworkManager } from './NetworkManager';
/**
 * Mesh WebRTC voice chat. Firebase Realtime Database carries SDP/ICE signaling
 * and each client's position. Proximity mode attenuates each peer's gain by
 * world distance; full-range mode uses a constant gain.
 */
export declare class VoiceChat {
    network: NetworkManager;
    running: boolean;
    micReady: boolean;
    mode: 'proximity' | 'full';
    pushToTalk: boolean;
    talking: boolean;
    private localStream;
    private audioContext;
    private peers;
    private listeners;
    private positionListener;
    private positionTimer;
    private remotePositions;
    private uid;
    private lobby;
    constructor(network: NetworkManager);
    start(): Promise<void>;
    stop(): void;
    setMode(mode: 'proximity' | 'full'): void;
    private voiceRef;
    private listenSignals;
    private listenMembers;
    private createPeer;
    private offerPeer;
    private answerPeer;
    private publishPosition;
    setPushToTalk(enabled: boolean): void;
    startTalking(): void;
    stopTalking(): void;
    private applyMicState;
    private updateGains;
    private volume;
    private radius;
}
