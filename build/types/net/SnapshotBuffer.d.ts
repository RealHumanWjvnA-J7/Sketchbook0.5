import * as THREE from 'three';
/**
 * Snapshot interpolation for remote players and vehicles.
 *
 * Each packet carries the sender's timestamp `t` (ms). The buffer learns the
 * offset between the sender's clock and ours from the fastest packets seen
 * recently (a sliding minimum), then renders every remote entity a short,
 * jitter-sized delay in the past and interpolates between the two packets
 * around that time: cubic Hermite (Catmull-Rom tangents) on position, slerp
 * on rotation. When packets stop it extrapolates briefly, then holds.
 *
 * Packets from older clients without `t` fall back to arrival time.
 */
export interface Snapshot {
    /** Sender time, ms. */
    t: number;
    position: THREE.Vector3;
    velocity: THREE.Vector3;
    hasVelocity: boolean;
    quaternion: THREE.Quaternion;
    /** Anything else to interpolate or read (wheels, animation...). */
    data: any;
}
export interface Sample {
    position: THREE.Vector3;
    velocity: THREE.Vector3;
    quaternion: THREE.Quaternion;
    /** The snapshots around the render time and the blend factor between them. */
    from: Snapshot;
    to: Snapshot;
    alpha: number;
    /** True while extrapolating past the newest packet. */
    extrapolating: boolean;
}
export declare function now(): number;
export declare class SnapshotBuffer {
    snapshots: Snapshot[];
    /** Smoothed send interval, ms. */
    interval: number;
    /** Arrival jitter above the fastest recent packet, ms. */
    jitter: number;
    private offsetSamples;
    private offset;
    private lastArrival;
    /** Playback clock in sender time. Drifts toward its target instead of jumping, so delay/offset updates never cause a hitch. */
    private playTime;
    private lastSampleAt;
    private readonly scratchSample;
    get latest(): Snapshot;
    /** Interpolation delay: one send interval plus room for most late packets (90th percentile). */
    get delay(): number;
    private lateness90;
    push(senderTime: number, position: THREE.Vector3, quaternion: THREE.Quaternion, velocity: THREE.Vector3 | null, data?: any, arrival?: number): void;
    clear(): void;
    /** Pose at the current render time. The returned object is reused between calls. */
    sample(at?: number): Sample;
    /** Seconds since the newest packet arrived (for "lost connection" handling). */
    silence(at?: number): number;
}
