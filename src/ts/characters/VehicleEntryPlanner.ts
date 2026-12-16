import * as THREE from 'three';
import * as CANNON from 'cannon';
import { CollisionGroups } from '../enums/CollisionGroups';

/**
 * Path planning for walking to a vehicle door.
 *
 * Vehicles (local ones and multiplayer proxies) are known exactly: every body
 * in the Vehicles collision group becomes a convex footprint (its shapes'
 * boxes, projected to XZ and grown by the character radius plus clearance).
 * The walk is planned on a visibility graph around those footprints, which
 * gives the shortest way round a car instead of a grid zig-zag. Static world
 * geometry (walls, containers, rails) is checked lazily with raycasts on the
 * edges the graph actually wants to use; a grid search is the fallback when
 * the graph cannot get through.
 */

export interface Point2 { x: number; z: number; }

export interface Footprint
{
	/** Convex polygon, counter-clockwise in the XZ plane (x right, z down the screen). */
	points: Point2[];
	body: CANNON.Body;
}

export interface EntryPlan
{
	waypoints: THREE.Vector3[];
	length: number;
	/** Point just outside the footprints, in line with the door; null when the door is reachable directly. */
	approach: THREE.Vector3 | null;
	usedFallback: boolean;
	/** False when no route was found and the plan is just a straight line. */
	reachable: boolean;
}

export const CHARACTER_RADIUS = 0.25;
/** Footprint growth used for planning: radius plus a little air. */
export const PLAN_MARGIN = CHARACTER_RADIUS + 0.22;
/** Footprint growth used when checking a shortcut while walking. */
export const TIGHT_MARGIN = CHARACTER_RADIUS + 0.02;
const NODE_PAD = 0.14;
const BODY_LOW = 0.2;		// above the feet: lower parts of a vehicle can be stepped past
const BODY_HIGH = 1.75;		// head height: wings and rotors above this don't block

function clamp(v: number, a: number, b: number): number { return Math.max(a, Math.min(b, v)); }
export function flatDistance(a: { x: number; z: number }, b: { x: number; z: number }): number
{
	const dx = a.x - b.x; const dz = a.z - b.z; return Math.sqrt(dx * dx + dz * dz);
}

function cross(o: Point2, a: Point2, b: Point2): number { return (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x); }

/** Andrew's monotone chain. Returns a CCW hull (positive cross product orientation). */
export function convexHull(input: Point2[]): Point2[]
{
	const pts = input.slice().sort((a, b) => a.x === b.x ? a.z - b.z : a.x - b.x);
	if (pts.length < 3) return pts;
	const lower: Point2[] = [];
	for (const p of pts)
	{
		while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-9) lower.pop();
		lower.push(p);
	}
	const upper: Point2[] = [];
	for (let i = pts.length - 1; i >= 0; i--)
	{
		const p = pts[i];
		while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-9) upper.pop();
		upper.push(p);
	}
	upper.pop(); lower.pop();
	return lower.concat(upper);
}

/** Outward unit normal of edge i (from points[i] to points[i+1]) for a CCW polygon. */
function edgeNormal(points: Point2[], i: number): Point2
{
	const a = points[i]; const b = points[(i + 1) % points.length];
	const ex = b.x - a.x; const ez = b.z - a.z; const len = Math.sqrt(ex * ex + ez * ez) || 1;
	return { x: ez / len, z: -ex / len };
}

/** Grow a convex CCW polygon outward by `amount` (mitred corners, capped). */
export function growPolygon(points: Point2[], amount: number): Point2[]
{
	const n = points.length; if (n < 3) return points.slice();
	const out: Point2[] = [];
	for (let i = 0; i < n; i++)
	{
		const prev = edgeNormal(points, (i - 1 + n) % n); const next = edgeNormal(points, i);
		let mx = prev.x + next.x; let mz = prev.z + next.z; const ml = Math.sqrt(mx * mx + mz * mz);
		if (ml < 1e-6) { mx = next.x; mz = next.z; }
		else
		{
			mx /= ml; mz /= ml;
			const cosHalf = clamp(mx * next.x + mz * next.z, .35, 1);
			mx /= cosHalf; mz /= cosHalf;
		}
		out.push({ x: points[i].x + mx * amount, z: points[i].z + mz * amount });
	}
	return out;
}

export function pointInPolygon(p: Point2, points: Point2[], tolerance: number = 0): boolean
{
	const n = points.length; if (n < 3) return false;
	for (let i = 0; i < n; i++)
	{
		const a = points[i]; const nrm = edgeNormal(points, i);
		if ((p.x - a.x) * nrm.x + (p.z - a.z) * nrm.z > -tolerance) return false;
	}
	return true;
}

/** Length of the part of segment a→b that lies inside the convex polygon (Cyrus–Beck). */
export function segmentInsideLength(a: Point2, b: Point2, points: Point2[]): number
{
	const n = points.length; if (n < 3) return 0;
	const dx = b.x - a.x; const dz = b.z - a.z; const len = Math.sqrt(dx * dx + dz * dz);
	let tEnter = 0; let tLeave = 1;
	for (let i = 0; i < n; i++)
	{
		const p = points[i]; const nrm = edgeNormal(points, i);
		const num = (p.x - a.x) * nrm.x + (p.z - a.z) * nrm.z;	// > 0: a is on the inner side
		const den = dx * nrm.x + dz * nrm.z;
		if (Math.abs(den) < 1e-9)
		{
			if (num < 0) return 0;	// parallel and outside this edge
			continue;
		}
		const t = num / den;
		if (den > 0) tLeave = Math.min(tLeave, t); else tEnter = Math.max(tEnter, t);
		if (tEnter >= tLeave) return 0;
	}
	return Math.max(0, tLeave - tEnter) * len;
}

/** Closest point on the polygon boundary to p, pushed `extra` outward. */
function pushOutOfPolygon(p: Point2, points: Point2[], extra: number): Point2
{
	let best: Point2 = null; let bestDist = Number.POSITIVE_INFINITY;
	for (let i = 0; i < points.length; i++)
	{
		const a = points[i]; const b = points[(i + 1) % points.length];
		const ex = b.x - a.x; const ez = b.z - a.z; const l2 = ex * ex + ez * ez || 1;
		const t = clamp(((p.x - a.x) * ex + (p.z - a.z) * ez) / l2, 0, 1);
		const qx = a.x + ex * t; const qz = a.z + ez * t;
		const d = Math.sqrt((p.x - qx) * (p.x - qx) + (p.z - qz) * (p.z - qz));
		if (d < bestDist)
		{
			const nrm = edgeNormal(points, i);
			bestDist = d; best = { x: qx + nrm.x * extra, z: qz + nrm.z * extra };
		}
	}
	return best === null ? { x: p.x, z: p.z } : best;
}

const tmpVec = new CANNON.Vec3();
const tmpMin = new CANNON.Vec3();
const tmpMax = new CANNON.Vec3();

/**
 * Footprints of every vehicle-group body near `center`. One hull per body
 * (cars are convex anyway); aircraft use one hull per shape so the gap under
 * a wing stays open.
 */
export function collectFootprints(physicsWorld: CANNON.World, center: Point2, radius: number, feetY: number, margin: number): Footprint[]
{
	const result: Footprint[] = [];
	if (physicsWorld === undefined || physicsWorld === null) return result;
	for (const body of physicsWorld.bodies)
	{
		if (body.shapes.length === 0) continue;
		const isVehicle = (body.collisionFilterGroup & CollisionGroups.Vehicles) !== 0;
		const isStatic = !isVehicle && (body.collisionFilterGroup & CollisionGroups.Default) !== 0 && body.mass === 0 && body.type !== CANNON.Body.KINEMATIC;
		if (!isVehicle && !isStatic) continue;
		const dx = body.position.x - center.x; const dz = body.position.z - center.z;
		const reach = radius + ((body as any).boundingRadius > 0 ? (body as any).boundingRadius : 6);
		if (dx * dx + dz * dz > reach * reach) continue;
		if (isStatic) { collectStaticBoxes(body, feetY, margin, result); continue; }

		const perShape = body.shapes.length > 1 && body.shapes.some((shape, i) =>
		{
			(shape as any).calculateWorldAABB(body.shapeOffsets[i], body.shapeOrientations[i], tmpMin, tmpMax);
			return (tmpMax.x - tmpMin.x) > 6 || (tmpMax.z - tmpMin.z) > 9;	// long wings / rotor discs
		});
		let merged: Point2[] = [];
		for (let i = 0; i < body.shapes.length; i++)
		{
			const shape = body.shapes[i];
			(shape as any).calculateWorldAABB(body.shapeOffsets[i], body.shapeOrientations[i], tmpMin, tmpMax);
			const corners: Point2[] = []; let minY = Number.POSITIVE_INFINITY; let maxY = Number.NEGATIVE_INFINITY;
			for (let c = 0; c < 8; c++)
			{
				tmpVec.set(
					(c & 1) ? tmpMax.x + margin : tmpMin.x - margin,
					(c & 2) ? tmpMax.y : tmpMin.y,
					(c & 4) ? tmpMax.z + margin : tmpMin.z - margin);
				const world = body.quaternion.vmult(tmpVec);
				world.vadd(body.position, world);
				minY = Math.min(minY, world.y); maxY = Math.max(maxY, world.y);
				corners.push({ x: world.x, z: world.z });
			}
			if (maxY < feetY + BODY_LOW || minY > feetY + BODY_HIGH) continue;
			if (perShape) result.push({ points: convexHull(corners), body });
			else merged = merged.concat(corners);
		}
		if (merged.length >= 3) result.push({ points: convexHull(merged), body });
	}
	return result;
}

/**
 * Upright static boxes (walls, containers, crates from the map's collider
 * boxes) become footprints too, so the graph routes round them directly.
 * Tilted boxes (ramps) and anything low enough to step onto are left to the
 * raycast check.
 */
function collectStaticBoxes(body: CANNON.Body, feetY: number, margin: number, out: Footprint[]): void
{
	for (let i = 0; i < body.shapes.length; i++)
	{
		const shape = body.shapes[i] as any;
		if (shape.type !== 4 /* CANNON.Shape.types.BOX */ || shape.halfExtents === undefined) continue;
		const he = shape.halfExtents as CANNON.Vec3;
		if (he.x > 60 || he.z > 60 || he.y > 60) continue;
		const orientation: CANNON.Quaternion = (body.quaternion as any).mult(body.shapeOrientations[i]);
		const offset: CANNON.Vec3 = (body.quaternion.vmult(body.shapeOffsets[i]) as any).vadd(body.position);
		const corners: Point2[] = []; const ys: number[] = [];
		for (let c = 0; c < 8; c++)
		{
			tmpVec.set((c & 1) ? he.x : -he.x, (c & 2) ? he.y : -he.y, (c & 4) ? he.z : -he.z);
			const w: CANNON.Vec3 = (orientation.vmult(tmpVec) as any).vadd(offset);
			ys.push(w.y); corners.push({ x: w.x, z: w.z });
		}
		const minY = Math.min(...ys); const maxY = Math.max(...ys);
		if (ys.some((y) => Math.abs(y - minY) > .05 && Math.abs(y - maxY) > .05)) continue;	// tilted
		if (maxY < feetY + .35 || minY > feetY + BODY_HIGH) continue;
		const hull = convexHull(corners);
		if (hull.length >= 3) out.push({ points: growPolygon(hull, margin), body });
	}
}

const staticMask = CollisionGroups.Default | CollisionGroups.TrimeshColliders;
const rayResult = new CANNON.RaycastResult();
const rayFrom = new CANNON.Vec3();
const rayTo = new CANNON.Vec3();

/**
 * Raycast against the static world at knee and chest height. Hits on walkable
 * surfaces (ground, ramps) don't count as blocking.
 */
export function staticSegmentClear(physicsWorld: CANNON.World, a: THREE.Vector3, b: THREE.Vector3): boolean
{
	if (physicsWorld === undefined || physicsWorld === null || typeof physicsWorld.raycastClosest !== 'function') return true;
	const len = flatDistance(a, b); if (len < .05) return true;
	for (const height of [0.45, 1.1])
	{
		rayFrom.set(a.x, a.y + height, a.z); rayTo.set(b.x, b.y + height, b.z);
		rayResult.reset();
		let hit = false;
		try { hit = physicsWorld.raycastClosest(rayFrom, rayTo, { collisionFilterMask: staticMask, skipBackfaces: true }, rayResult); }
		catch (e) { hit = false; }
		if (!hit) continue;
		if (rayResult.hitNormalWorld.y > 0.6) continue;		// walkable slope
		const hx = rayResult.hitPointWorld.x - a.x; const hz = rayResult.hitPointWorld.z - a.z;
		if (Math.sqrt(hx * hx + hz * hz) > len - .08) continue;	// touching the end point
		return false;
	}
	return true;
}

function segmentBlockedByFootprints(a: Point2, b: Point2, polygons: Point2[][], tolerance: number = 0.03): boolean
{
	for (const poly of polygons) if (segmentInsideLength(a, b, poly) > tolerance) return true;
	return false;
}

export function insideAny(p: Point2, polygons: Point2[][], tolerance: number = 0): boolean
{
	for (const poly of polygons) if (pointInPolygon(p, poly, tolerance)) return true;
	return false;
}

/** Path is clear of the (tight) vehicle footprints. Cheap; used every frame while walking. */
export function footprintSegmentClear(a: Point2, b: Point2, footprints: Footprint[]): boolean
{
	for (const fp of footprints) if (segmentInsideLength(a, b, fp.points) > 0.03) return false;
	return true;
}

interface GraphNode { x: number; z: number; }

/** Shortest path start→goal on the visibility graph of the grown footprints. */
function visibilityPath(physicsWorld: CANNON.World, start: THREE.Vector3, goal: THREE.Vector3, polygons: Point2[][], checkStatic: boolean): { points: THREE.Vector3[]; length: number } | null
{
	const nodes: GraphNode[] = [{ x: start.x, z: start.z }, { x: goal.x, z: goal.z }];
	for (const poly of polygons)
	{
		const padded = growPolygon(poly, NODE_PAD);
		for (const p of padded) if (!insideAny(p, polygons, 0.01)) nodes.push(p);
	}
	const n = nodes.length;
	const blockedStatic: { [k: string]: boolean } = {};
	const ySpan = goal.y - start.y; const totalFlat = Math.max(.01, flatDistance(start, goal));
	const yOf = (node: GraphNode): number => start.y + ySpan * clamp(flatDistance(start, node) / totalFlat, 0, 1);
	const visible = (i: number, j: number): boolean => !segmentBlockedByFootprints(nodes[i], nodes[j], polygons);

	for (let attempt = 0; attempt < 10; attempt++)
	{
		// A* over the complete graph; edges are tested on demand.
		const g = new Array(n).fill(Number.POSITIVE_INFINITY); const parent = new Array(n).fill(-1); const done = new Array(n).fill(false);
		g[0] = 0;
		for (;;)
		{
			let current = -1; let bestF = Number.POSITIVE_INFINITY;
			for (let i = 0; i < n; i++)
			{
				if (done[i] || g[i] === Number.POSITIVE_INFINITY) continue;
				const f = g[i] + flatDistance(nodes[i], nodes[1]);
				if (f < bestF) { bestF = f; current = i; }
			}
			if (current === -1 || current === 1) break;
			done[current] = true;
			for (let j = 0; j < n; j++)
			{
				if (done[j] || j === current) continue;
				const k = current < j ? current + ':' + j : j + ':' + current;
				if (blockedStatic[k] === true) continue;
				const cost = g[current] + flatDistance(nodes[current], nodes[j]);
				if (cost >= g[j]) continue;
				if (!visible(current, j)) continue;
				g[j] = cost; parent[j] = current;
			}
		}
		if (g[1] === Number.POSITIVE_INFINITY) return null;

		const chain: number[] = []; for (let c = 1; c !== -1; c = parent[c]) chain.push(c); chain.reverse();
		const points = chain.map((i) => new THREE.Vector3(nodes[i].x, yOf(nodes[i]), nodes[i].z));
		points[0].y = start.y; points[points.length - 1].y = goal.y;
		if (!checkStatic) return { points, length: g[1] };

		let clear = true;
		for (let s = 0; s < chain.length - 1; s++)
		{
			if (!staticSegmentClear(physicsWorld, points[s], points[s + 1]))
			{
				const a = chain[s]; const b = chain[s + 1];
				blockedStatic[a < b ? a + ':' + b : b + ':' + a] = true; clear = false;
			}
		}
		if (clear) return { points, length: g[1] };
	}
	return null;
}

/** Grid A* fallback: footprints are hard obstacles, static geometry is raycast. */
function gridPath(physicsWorld: CANNON.World, start: THREE.Vector3, goal: THREE.Vector3, polygons: Point2[][]): THREE.Vector3[] | null
{
	const cell = .5; const pad = 6;
	const minX = Math.min(start.x, goal.x) - pad; const minZ = Math.min(start.z, goal.z) - pad;
	const w = clamp(Math.ceil((Math.max(start.x, goal.x) + pad - minX) / cell), 4, 64);
	const h = clamp(Math.ceil((Math.max(start.z, goal.z) + pad - minZ) / cell), 4, 64);
	const cx = (i: number): number => minX + (i + .5) * cell; const cz = (j: number): number => minZ + (j + .5) * cell;
	const toCell = (p: Point2): [number, number] => [clamp(Math.floor((p.x - minX) / cell), 0, w - 1), clamp(Math.floor((p.z - minZ) / cell), 0, h - 1)];
	const [si, sj] = toCell(start); const [gi, gj] = toCell(goal);
	const id = (i: number, j: number): number => j * w + i;
	const blockedCell = new Int8Array(w * h);	// 0 unknown, 1 free, 2 blocked
	const isFree = (i: number, j: number): boolean =>
	{
		const k = id(i, j);
		if (blockedCell[k] === 0) blockedCell[k] = (i === si && j === sj) || (i === gi && j === gj) || !insideAny({ x: cx(i), z: cz(j) }, polygons) ? 1 : 2;
		return blockedCell[k] === 1;
	};
	const g = new Float32Array(w * h).fill(Number.POSITIVE_INFINITY); const parent = new Int32Array(w * h).fill(-1);
	const closed = new Uint8Array(w * h); const open: number[] = [id(si, sj)]; g[id(si, sj)] = 0;
	const y = start.y; let iterations = 0;
	const heuristic = (k: number): number => Math.hypot(cx(k % w) - goal.x, cz(Math.floor(k / w)) - goal.z);
	while (open.length > 0 && iterations++ < 3000)
	{
		let bi = 0; let bf = Number.POSITIVE_INFINITY;
		for (let o = 0; o < open.length; o++) { const f = g[open[o]] + heuristic(open[o]); if (f < bf) { bf = f; bi = o; } }
		const current = open[bi]; open.splice(bi, 1);
		if (closed[current] === 1) continue; closed[current] = 1;
		const ci = current % w; const cj = Math.floor(current / w);
		if (ci === gi && cj === gj)
		{
			const out: THREE.Vector3[] = [];
			for (let k = current; k !== -1; k = parent[k]) out.push(new THREE.Vector3(cx(k % w), y, cz(Math.floor(k / w))));
			out.reverse(); out[0] = start.clone(); out[out.length - 1] = goal.clone();
			return out;
		}
		for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++)
		{
			if (di === 0 && dj === 0) continue;
			const ni = ci + di; const nj = cj + dj;
			if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue;
			const nk = id(ni, nj); if (closed[nk] === 1 || !isFree(ni, nj)) continue;
			if (di !== 0 && dj !== 0 && (!isFree(ci + di, cj) || !isFree(ci, cj + dj))) continue;
			const cost = g[current] + cell * (di !== 0 && dj !== 0 ? 1.414 : 1);
			if (cost >= g[nk]) continue;
			if (!staticSegmentClear(physicsWorld, new THREE.Vector3(cx(ci), y, cz(cj)), new THREE.Vector3(cx(ni), y, cz(nj)))) continue;
			g[nk] = cost; parent[nk] = current; open.push(nk);
		}
	}
	return null;
}

/** Remove points that a straight, clear walk can skip. */
function smooth(physicsWorld: CANNON.World, points: THREE.Vector3[], polygons: Point2[][]): THREE.Vector3[]
{
	if (points.length <= 2) return points;
	const out: THREE.Vector3[] = [points[0]]; let anchor = 0;
	for (let i = 2; i < points.length; i++)
	{
		if (segmentBlockedByFootprints(points[anchor], points[i], polygons) || !staticSegmentClear(physicsWorld, points[anchor], points[i]))
		{
			out.push(points[i - 1]); anchor = i - 1;
		}
	}
	out.push(points[points.length - 1]);
	return out;
}

function pathLength(points: THREE.Vector3[]): number
{
	let total = 0; for (let i = 1; i < points.length; i++) total += flatDistance(points[i - 1], points[i]);
	return total;
}

/** Side of the target vehicle the door is on, as a horizontal unit vector. */
function doorAxis(targetBody: CANNON.Body, goal: THREE.Vector3, fallback: THREE.Vector3): THREE.Vector3
{
	const dir = fallback.clone().setY(0);
	if (targetBody !== null && targetBody !== undefined && targetBody.shapes.length > 0)
	{
		const local = targetBody.quaternion.inverse().vmult(new CANNON.Vec3(goal.x - targetBody.position.x, 0, goal.z - targetBody.position.z));
		(targetBody.shapes[0] as any).calculateWorldAABB(targetBody.shapeOffsets[0], targetBody.shapeOrientations[0], tmpMin, tmpMax);
		const halfX = Math.max(.3, (tmpMax.x - tmpMin.x) / 2); const halfZ = Math.max(.3, (tmpMax.z - tmpMin.z) / 2);
		const sideways = Math.abs(local.x) / halfX >= Math.abs(local.z) / halfZ;
		const axisLocal = sideways ? new CANNON.Vec3(Math.sign(local.x) || 1, 0, 0) : new CANNON.Vec3(0, 0, Math.sign(local.z) || 1);
		const axis = targetBody.quaternion.vmult(axisLocal);
		dir.set(axis.x, 0, axis.z);
	}
	if (dir.lengthSq() < 1e-6) dir.set(1, 0, 0);
	return dir.normalize();
}

interface PlanContext
{
	physicsWorld: CANNON.World;
	start: THREE.Vector3;
	goal: THREE.Vector3;
	targetBody: CANNON.Body;
	checkStatic: boolean;
	tight: Point2[][];
}

/** One planning attempt with footprints grown by `margin`. Null when this margin can't get there. */
function attemptPlan(ctx: PlanContext, margin: number): EntryPlan | null
{
	const { physicsWorld, start, goal, targetBody, checkStatic, tight } = ctx;
	const center = { x: (start.x + goal.x) / 2, z: (start.z + goal.z) / 2 };
	const span = flatDistance(start, goal) / 2 + 8;
	const feetY = Math.min(start.y, goal.y);
	const polygons = collectFootprints(physicsWorld, center, span, feetY, margin).map((f) => f.points);

	// Approach point: out from the door, square to the vehicle side, outside every footprint,
	// and reachable from the door without passing through anything.
	let approach: THREE.Vector3 = goal.clone();
	if (insideAny(goal, polygons))
	{
		const dir = doorAxis(targetBody, goal, new THREE.Vector3(goal.x - start.x, 0, goal.z - start.z));
		let found = false;
		for (let d = .15; d <= 2.01 && !found; d += .1)
		{
			const candidate = new THREE.Vector3(goal.x + dir.x * (d + NODE_PAD), goal.y, goal.z + dir.z * (d + NODE_PAD));
			if (insideAny(candidate, polygons)) continue;
			if (segmentBlockedByFootprints(goal, candidate, tight)) break;
			approach = candidate; found = true;
		}
		if (!found) return null;
	}

	// Start inside a grown footprint (standing against a car or wall): step to its edge first.
	let from = start.clone(); const prefix: THREE.Vector3[] = [];
	for (let pass = 0; pass < 3; pass++)
	{
		let moved = false;
		for (const poly of polygons)
		{
			if (!pointInPolygon(from, poly)) continue;
			const p = pushOutOfPolygon(from, poly, NODE_PAD * .5); from = new THREE.Vector3(p.x, from.y, p.z); moved = true;
		}
		if (!moved) break;
	}
	if (flatDistance(from, start) > .12) prefix.push(from.clone());

	const core = visibilityPath(physicsWorld, from, approach, polygons, checkStatic);
	if (core === null) return null;
	const waypoints = prefix.concat(core.points.slice(1));
	const hasApproach = flatDistance(approach, goal) > .05;
	if (hasApproach) waypoints.push(goal.clone());
	// Skip the approach point when the corner before it already sees the door from close by.
	if (hasApproach && waypoints.length >= 3)
	{
		const before = waypoints[waypoints.length - 3];
		if (!segmentBlockedByFootprints(before, goal, tight) && flatDistance(before, goal) < 1.2) waypoints.splice(waypoints.length - 2, 1);
	}
	return { waypoints, length: pathLength([start].concat(waypoints)), approach: hasApproach ? approach : null, usedFallback: false, reachable: true };
}

/**
 * Plan a walk from `start` (character feet) to the door point `goal`.
 * `targetBody` is the vehicle being entered: when the door is close to the
 * car (it always is), the last leg comes in square to that side of the car.
 * Tries comfortable clearance first, then squeezes (narrow gaps between
 * parked cars or a wall), then a grid search for awkward static geometry.
 */
export function planEntryPath(physicsWorld: CANNON.World, start: THREE.Vector3, goal: THREE.Vector3, targetBody: CANNON.Body, options: { checkStatic?: boolean; margin?: number; allowGrid?: boolean } = {}): EntryPlan
{
	const checkStatic = options.checkStatic !== false;
	const allowGrid = options.allowGrid !== false && checkStatic;
	const margin = options.margin !== undefined ? options.margin : PLAN_MARGIN;
	const center = { x: (start.x + goal.x) / 2, z: (start.z + goal.z) / 2 };
	const span = flatDistance(start, goal) / 2 + 8;
	const feetY = Math.min(start.y, goal.y);
	const tight = collectFootprints(physicsWorld, center, span, feetY, TIGHT_MARGIN).map((f) => f.points);

	// Straight in when nothing is really in the way.
	if (!segmentBlockedByFootprints(start, goal, tight) && (!checkStatic || staticSegmentClear(physicsWorld, start, goal)))
	{
		return { waypoints: [goal.clone()], length: flatDistance(start, goal), approach: null, usedFallback: false, reachable: true };
	}

	const ctx: PlanContext = { physicsWorld, start, goal, targetBody, checkStatic, tight };
	const plan = attemptPlan(ctx, margin) || (margin > TIGHT_MARGIN + .01 ? attemptPlan(ctx, TIGHT_MARGIN + .01) : null);
	if (plan !== null) return plan;

	if (allowGrid)
	{
		const grid = gridPath(physicsWorld, start, goal, tight);
		if (grid !== null)
		{
			const points = smooth(physicsWorld, grid, tight);
			return { waypoints: points.slice(1), length: pathLength(points), approach: null, usedFallback: true, reachable: true };
		}
	}
	return { waypoints: [goal.clone()], length: flatDistance(start, goal) * 3 + 50, approach: null, usedFallback: true, reachable: false };
}
