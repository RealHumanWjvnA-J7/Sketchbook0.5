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

export interface Snapshot
{
	/** Sender time, ms. */
	t: number;
	position: THREE.Vector3;
	velocity: THREE.Vector3;
	hasVelocity: boolean;
	quaternion: THREE.Quaternion;
	/** Anything else to interpolate or read (wheels, animation...). */
	data: any;
}

export interface Sample
{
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

const MAX_SNAPSHOTS = 24;
const OFFSET_WINDOW = 60;
const MAX_EXTRAPOLATION = .3;		// s
const TELEPORT_DISTANCE = 25;		// m between consecutive packets
const AT_REST = .3;					// m/s: a sent velocity below this means the sender was standing still

const tangentA = new THREE.Vector3();
const tangentB = new THREE.Vector3();

/** Average velocity between two snapshots, m/s. */
function tangent(from: Snapshot, to: Snapshot, out: THREE.Vector3): THREE.Vector3
{
	const seconds = Math.max(.001, (to.t - from.t) / 1000);
	return out.subVectors(to.position, from.position).divideScalar(seconds);
}

export function now(): number
{
	return typeof performance !== 'undefined' && performance.now !== undefined ? performance.now() : Date.now();
}

export class SnapshotBuffer
{
	public snapshots: Snapshot[] = [];
	/** Smoothed send interval, ms. */
	public interval: number = 50;
	/** Arrival jitter above the fastest recent packet, ms. */
	public jitter: number = 20;

	private offsetSamples: number[] = [];
	private offset: number = NaN;
	private lastArrival: number = NaN;
	/** Playback clock in sender time. Drifts toward its target instead of jumping, so delay/offset updates never cause a hitch. */
	private playTime: number = NaN;
	private lastSampleAt: number = NaN;

	private readonly scratchSample: Sample = {
		position: new THREE.Vector3(),
		velocity: new THREE.Vector3(),
		quaternion: new THREE.Quaternion(),
		from: null, to: null, alpha: 0, extrapolating: false,
	};

	public get latest(): Snapshot { return this.snapshots.length > 0 ? this.snapshots[this.snapshots.length - 1] : null; }

	/** Interpolation delay: one send interval plus room for most late packets (90th percentile). */
	public get delay(): number
	{
		return Math.max(60, Math.min(400, this.interval + this.lateness90 + 10));
	}

	private lateness90: number = 30;

	public push(senderTime: number, position: THREE.Vector3, quaternion: THREE.Quaternion, velocity: THREE.Vector3 | null, data: any = null, arrival: number = now()): void
	{
		const t = typeof senderTime === 'number' && isFinite(senderTime) && senderTime > 0 ? senderTime : arrival;
		const last = this.latest;
		if (last !== null && t <= last.t) return;	// duplicate or out of order

		// Clock offset: sliding minimum of (arrival - send time).
		const sample = arrival - t;
		this.offsetSamples.push(sample);
		if (this.offsetSamples.length > OFFSET_WINDOW) this.offsetSamples.shift();
		const minimum = Math.min(...this.offsetSamples);
		this.offset = minimum;
		this.jitter += ((sample - minimum) - this.jitter) * .1;
		const lateness = this.offsetSamples.map((value) => value - minimum).sort((x, y) => x - y);
		this.lateness90 = lateness[Math.min(lateness.length - 1, Math.floor(lateness.length * .9))];
		if (!isNaN(this.lastArrival) && last !== null && t - last.t < 400)
		{
			// Heartbeats from an idle sender aren't the send rate; only count moving packets.
			const sendGap = Math.max(5, t - last.t);
			this.interval += (sendGap - this.interval) * .1;
		}
		this.lastArrival = arrival;

		// Teleports (respawn, transfers): don't interpolate across them.
		if (last !== null && last.position.distanceTo(position) > TELEPORT_DISTANCE) this.snapshots.length = 0;
		// Senders skip packets while nothing changes. If the previous packet said "at rest" and this
		// one comes after such a pause, the pose was held until just before it: say so, instead of
		// spreading the first step of new movement across the whole pause.
		else if (last !== null && last.hasVelocity && last.velocity.length() < AT_REST && t - last.t > Math.max(150, this.interval * 3))
		{
			this.snapshots.push({ t: t - this.interval, position: last.position.clone(), velocity: new THREE.Vector3(), hasVelocity: true, quaternion: last.quaternion.clone(), data: last.data });
		}

		this.snapshots.push({
			t,
			position: position.clone(),
			velocity: velocity !== null ? velocity.clone() : new THREE.Vector3(),
			hasVelocity: velocity !== null,
			quaternion: quaternion.clone().normalize(),
			data,
		});
		if (this.snapshots.length > MAX_SNAPSHOTS) this.snapshots.shift();
	}

	public clear(): void
	{
		this.snapshots.length = 0;
		this.playTime = NaN;
	}

	/** Pose at the current render time. The returned object is reused between calls. */
	public sample(at: number = now()): Sample
	{
		const out = this.scratchSample;
		const count = this.snapshots.length;
		if (count === 0) return null;
		// Advance the playback clock at 92–108 % of real time toward its target.
		const target = at - this.offset - this.delay;
		if (isNaN(this.playTime) || isNaN(this.lastSampleAt) || Math.abs(target - this.playTime) > 500) this.playTime = target;
		else if (at > this.lastSampleAt)
		{
			const elapsed = at - this.lastSampleAt;
			const rate = Math.max(.92, Math.min(1.08, 1 + (target - this.playTime) / 400));
			this.playTime += elapsed * rate;
		}
		this.lastSampleAt = at;
		const renderTime = this.playTime;
		const first = this.snapshots[0]; const last = this.snapshots[count - 1];

		if (count === 1 || renderTime <= first.t)
		{
			const only = renderTime <= first.t ? first : last;
			out.position.copy(only.position); out.velocity.copy(only.velocity); out.quaternion.copy(only.quaternion);
			out.from = only; out.to = only; out.alpha = 0; out.extrapolating = false;
			return out;
		}

		if (renderTime >= last.t)
		{
			const ahead = Math.min(MAX_EXTRAPOLATION, (renderTime - last.t) / 1000);
			const before = this.snapshots[count - 2];
			// Don't run on past a packet that says the sender stopped.
			const atRest = last.hasVelocity && last.velocity.length() < AT_REST;
			const velocity = atRest ? tangentA.set(0, 0, 0) : last.t - before.t < 600 ? tangent(before, last, tangentA) : last.velocity;
			out.position.copy(last.position).addScaledVector(velocity, ahead);
			out.velocity.copy(velocity); out.quaternion.copy(last.quaternion);
			out.from = last; out.to = last; out.alpha = 1; out.extrapolating = ahead > 0;
			return out;
		}

		let i = count - 2;
		while (i > 0 && this.snapshots[i].t > renderTime) i--;
		const a = this.snapshots[i]; const b = this.snapshots[i + 1];
		const span = Math.max(1, b.t - a.t);
		const s = Math.max(0, Math.min(1, (renderTime - a.t) / span));
		const dt = span / 1000;

		if (dt < .6)
		{
			// Cubic Hermite through both packets. Tangents come from the neighbouring packets
			// (Catmull-Rom on the real timestamps) rather than the sent velocity: a sender
			// below 30 fps runs its physics in slow motion, so its velocity doesn't match
			// wall-clock time, and Hermite with mismatched tangents stutters.
			const prev = i > 0 ? this.snapshots[i - 1] : null;
			const next = i + 2 < count ? this.snapshots[i + 2] : null;
			tangent(prev !== null && a.t - prev.t < 600 ? prev : a, b, tangentA);
			tangent(a, next !== null && next.t - b.t < 600 ? next : b, tangentB);
			const s2 = s * s; const s3 = s2 * s;
			const h00 = 2 * s3 - 3 * s2 + 1; const h10 = s3 - 2 * s2 + s;
			const h01 = -2 * s3 + 3 * s2; const h11 = s3 - s2;
			out.position.set(
				h00 * a.position.x + h10 * dt * tangentA.x + h01 * b.position.x + h11 * dt * tangentB.x,
				h00 * a.position.y + h10 * dt * tangentA.y + h01 * b.position.y + h11 * dt * tangentB.y,
				h00 * a.position.z + h10 * dt * tangentA.z + h01 * b.position.z + h11 * dt * tangentB.z);
			// Derivative of the curve (m/s), for proxy bodies and wheel spin.
			const d00 = 6 * s2 - 6 * s; const d10 = 3 * s2 - 4 * s + 1; const d01 = -d00; const d11 = 3 * s2 - 2 * s;
			out.velocity.set(
				(d00 * a.position.x + d01 * b.position.x) / dt + d10 * tangentA.x + d11 * tangentB.x,
				(d00 * a.position.y + d01 * b.position.y) / dt + d10 * tangentA.y + d11 * tangentB.y,
				(d00 * a.position.z + d01 * b.position.z) / dt + d10 * tangentA.z + d11 * tangentB.z);
		}
		else
		{
			out.position.copy(a.position).lerp(b.position, s);
			out.velocity.subVectors(b.position, a.position).divideScalar(Math.max(.001, dt));
		}
		THREE.Quaternion.slerp(a.quaternion, b.quaternion, out.quaternion, s);
		out.from = a; out.to = b; out.alpha = s; out.extrapolating = false;
		return out;
	}

	/** Seconds since the newest packet arrived (for "lost connection" handling). */
	public silence(at: number = now()): number
	{
		return isNaN(this.lastArrival) ? Number.POSITIVE_INFINITY : (at - this.lastArrival) / 1000;
	}
}
