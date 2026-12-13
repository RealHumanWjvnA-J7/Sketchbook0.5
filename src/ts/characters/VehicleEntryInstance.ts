import * as THREE from 'three';
import * as CANNON from 'cannon';
import { VehicleSeat } from '../vehicles/VehicleSeat';
import { Character } from './Character';
import { CollisionGroups } from '../enums/CollisionGroups';

interface GridPathNode { x: number; z: number; g: number; f: number; parent: string; }

function key(x: number, z: number): string { return String(x) + ':' + String(z); }
function clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, value)); }
function flatDistance(a: THREE.Vector3, b: THREE.Vector3): number { return Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z)); }

function segmentClear(physicsWorld: CANNON.World, fromX: number, fromZ: number, toX: number, toZ: number, y: number, mask: number = CollisionGroups.Default | CollisionGroups.Vehicles | CollisionGroups.TrimeshColliders): boolean
{
	if (physicsWorld === undefined || physicsWorld === null || typeof physicsWorld.raycastClosest !== 'function') return true;
	const dx = toX - fromX; const dz = toZ - fromZ; const totalLength = Math.sqrt(dx * dx + dz * dz);
	if (totalLength < .001) return true;
	const from = new CANNON.Vec3(fromX, y, fromZ); const to = new CANNON.Vec3(toX, y, toZ);
	const result = new CANNON.RaycastResult(); let hit = false;
	try
	{
		hit = physicsWorld.raycastClosest(from, to, {
			collisionFilterMask: mask,
			skipBackfaces: true,
		}, result);
	}
	catch (e) { return true; }
	if (!hit) return true;
	const hitDx = result.hitPointWorld.x - fromX; const hitDz = result.hitPointWorld.z - fromZ;
	const hitDistance = Math.sqrt(hitDx * hitDx + hitDz * hitDz);
	return hitDistance > totalLength - .1;	// hit at destination doesn't block
}

/** 8-connected local-grid A*. Produces XZ waypoints; no external navmesh. */
function findGridPath(physicsWorld: CANNON.World, start: THREE.Vector3, goal: THREE.Vector3): THREE.Vector3[] | null
{
	const cellSize = .55; const padding = 5;
	const minX = Math.min(start.x, goal.x) - padding; const maxX = Math.max(start.x, goal.x) + padding;
	const minZ = Math.min(start.z, goal.z) - padding; const maxZ = Math.max(start.z, goal.z) + padding;
	const width = clamp(Math.ceil((maxX - minX) / cellSize), 4, 48); const height = clamp(Math.ceil((maxZ - minZ) / cellSize), 4, 48);
	const y = start.y;
	const cellX = (x: number): number => minX + (x + .5) * cellSize;
	const cellZ = (z: number): number => minZ + (z + .5) * cellSize;
	const cellCenter = (x: number, z: number): THREE.Vector3 => new THREE.Vector3(cellX(x), y, cellZ(z));
	const cellOf = (point: THREE.Vector3): { x: number; z: number } => ({
		x: clamp(Math.floor((point.x - minX) / cellSize), 0, width - 1),
		z: clamp(Math.floor((point.z - minZ) / cellSize), 0, height - 1),
	});
	const cellDistance = (x: number, z: number, target: THREE.Vector3): number =>
	{
		const dx = cellX(x) - target.x; const dz = cellZ(z) - target.z; return Math.sqrt(dx * dx + dz * dz);
	};

	const startCell = cellOf(start); const goalCell = cellOf(goal);
	const startKey = key(startCell.x, startCell.z); const goalKey = key(goalCell.x, goalCell.z);
	const open: { [k: string]: GridPathNode } = {}; const closed: { [k: string]: boolean } = {};
	const gScore: { [k: string]: number } = {}; const allNodes: { [k: string]: GridPathNode } = {};
	const startNode: GridPathNode = { x: startCell.x, z: startCell.z, g: 0, f: cellDistance(startCell.x, startCell.z, goal), parent: '' };
	open[startKey] = startNode; allNodes[startKey] = startNode; gScore[startKey] = 0;
	let iterations = 0; const maxIterations = width * height * 3;

	while (Object.keys(open).length > 0 && iterations++ < maxIterations)
	{
		let currentKey = ''; let currentF = Number.POSITIVE_INFINITY;
		for (const k in open) if (open.hasOwnProperty(k) && open[k].f < currentF) { currentKey = k; currentF = open[k].f; }
		if (currentKey === '') break;
		const current = open[currentKey]; delete open[currentKey]; closed[currentKey] = true;

		if (currentKey === goalKey)
		{
			const reverse: THREE.Vector3[] = []; let cursorKey = currentKey;
			while (cursorKey !== '')
			{
				const node = allNodes[cursorKey]; if (node === undefined) break;
				reverse.push(cellCenter(node.x, node.z)); cursorKey = node.parent;
			}
			const result = reverse.reverse(); result.push(goal.clone().setY(y));
			const compacted: THREE.Vector3[] = [];
			for (const point of result)
			{
				if (compacted.length > 0 && flatDistance(compacted[compacted.length - 1], point) < .15) continue;
				compacted.push(point);
			}
			return compacted;
		}

		const currentCenter = cellCenter(current.x, current.z);
		for (let dz = -1; dz <= 1; dz++)
		{
			for (let dx = -1; dx <= 1; dx++)
			{
				if (dx === 0 && dz === 0) continue;
				const nx = current.x + dx; const nz = current.z + dz;
				if (nx < 0 || nz < 0 || nx >= width || nz >= height) continue;
				const nextKey = key(nx, nz); if (closed[nextKey] === true) continue;
				const nextCenter = cellCenter(nx, nz);
				if (!segmentClear(physicsWorld, currentCenter.x, currentCenter.z, nextCenter.x, nextCenter.z, y)) continue;
				if (dx !== 0 && dz !== 0)
				{
					const sideA = cellCenter(current.x + dx, current.z); const sideB = cellCenter(current.x, current.z + dz);
					if (!segmentClear(physicsWorld, currentCenter.x, currentCenter.z, sideA.x, sideA.z, y)) continue;
					if (!segmentClear(physicsWorld, currentCenter.x, currentCenter.z, sideB.x, sideB.z, y)) continue;
				}

				const tentativeG = current.g + cellSize * (dx !== 0 && dz !== 0 ? 1.414 : 1);
				if (gScore[nextKey] !== undefined && tentativeG >= gScore[nextKey]) continue;
				const node: GridPathNode = { x: nx, z: nz, g: tentativeG, f: tentativeG + cellDistance(nx, nz, goal) * 1.05, parent: currentKey };
				gScore[nextKey] = tentativeG; open[nextKey] = node; allNodes[nextKey] = node;
			}
		}
	}
	return null;
}

export class VehicleEntryInstance
{
	public character: Character;
	public targetSeat: VehicleSeat;
	public entryPoint: THREE.Object3D;
	public wantsToDrive: boolean = false;

	private waypoints: THREE.Vector3[] = [];
	private waypointIndex: number = 0;
	private lastHorizontalDistance: number = Number.POSITIVE_INFINITY;
	private blockedTime: number = 0;
	private approachTime: number = 0;
	private planned: boolean = false;
	private readonly arrivalRadius: number = .3;
	private readonly directRange: number = 3;
	private readonly entryHeightTolerance: number = 2;

	constructor(character: Character) { this.character = character; }

	public update(timeStep: number): void
	{
		if (this.entryPoint === null || this.entryPoint === undefined || this.targetSeat === null || this.targetSeat === undefined) return;
		const safeTimeStep = isFinite(timeStep) ? clamp(timeStep, 0, .1) : 0;
		const entryPointWorldPos = new THREE.Vector3(); this.entryPoint.getWorldPosition(entryPointWorldPos);
		if (!isFinite(entryPointWorldPos.x) || !isFinite(entryPointWorldPos.y) || !isFinite(entryPointWorldPos.z)) return;
		const characterWorldPos = new THREE.Vector3(); this.character.getWorldPosition(characterWorldPos);
		if (!isFinite(characterWorldPos.x) || !isFinite(characterWorldPos.y) || !isFinite(characterWorldPos.z)) return;

		const viewVector = new THREE.Vector3().subVectors(entryPointWorldPos, characterWorldPos);
		const heightDifference = Math.abs(viewVector.y); const horizontalDistanceToGoal = flatDistance(entryPointWorldPos, characterWorldPos);
		if (horizontalDistanceToGoal < this.arrivalRadius && this.character.charState.canEnterVehicles && heightDifference < this.entryHeightTolerance)
		{
			this.character.enterVehicle(this.targetSeat, this.entryPoint); return;
		}

		this.approachTime += safeTimeStep; if (this.approachTime > 20) { this.cancel(); return; }

		// Close to the door: go straight in (original behaviour), no grid detour.
		const closeDirect = horizontalDistanceToGoal <= this.directRange;
		if (closeDirect)
		{
			this.waypoints = [entryPointWorldPos.clone().setY(characterWorldPos.y)];
			this.waypointIndex = 0;
			this.planned = true;
		}
		else if (!this.planned) this.replan(characterWorldPos, entryPointWorldPos);

		while (this.waypointIndex < this.waypoints.length - 1)
		{
			const waypoint = this.waypoints[this.waypointIndex];
			if (flatDistance(waypoint, characterWorldPos) > .35) break;
			this.waypointIndex++;
		}

		let immediateTarget = entryPointWorldPos.clone(); immediateTarget.y = characterWorldPos.y;
		if (this.waypointIndex < this.waypoints.length)
		{
			immediateTarget = this.waypoints[this.waypointIndex].clone(); immediateTarget.y = characterWorldPos.y;
		}
		let horizontalDirection = new THREE.Vector3(immediateTarget.x - characterWorldPos.x, 0, immediateTarget.z - characterWorldPos.z);
		if (horizontalDirection.lengthSq() < .0001)
		{
			horizontalDirection = new THREE.Vector3(viewVector.x, 0, viewVector.z);
			if (horizontalDirection.lengthSq() < .0001) horizontalDirection.set(0, 0, 1); else horizontalDirection.normalize();
		}
		else horizontalDirection.normalize();
		this.character.setOrientation(horizontalDirection);

		if (horizontalDistanceToGoal > this.arrivalRadius)
		{
			const progress = this.lastHorizontalDistance - horizontalDistanceToGoal;
			if (progress < .002) this.blockedTime += safeTimeStep; else this.blockedTime = Math.max(0, this.blockedTime - safeTimeStep * 2);
			if (this.blockedTime > .5) { this.blockedTime = 0; this.replan(characterWorldPos, entryPointWorldPos); }
		}
		else this.blockedTime = 0;
		this.lastHorizontalDistance = horizontalDistanceToGoal;
		this.character.setArcadeVelocityTarget(.85);
	}

	private replan(start: THREE.Vector3, goal: THREE.Vector3): void
	{
		const physicsWorld = this.character.world?.physicsWorld;
		const path = findGridPath(physicsWorld, start, goal);
		if (path === null || path.length === 0) this.waypoints = [goal.clone().setY(start.y)];
		else
		{
			// Line-of-sight smoothing: skip intermediate cells whenever the straight
			// segment is clear. This removes most grid zig-zag / spin near doors.
			const points = path.map((point) => point.clone().setY(start.y));
			const smoothed: THREE.Vector3[] = [start.clone().setY(start.y)];
			let anchorIndex = 0;
			for (let i = 2; i < points.length; i++)
			{
				const from = points[anchorIndex]; const to = points[i];
				const previous = points[i - 1];
				if (!segmentClear(physicsWorld, from.x, from.z, to.x, to.z, start.y))
				{
					smoothed.push(previous.clone()); anchorIndex = i - 1;
				}
			}
			if (points.length > 0) smoothed.push(points[points.length - 1].clone());
			this.waypoints = smoothed.slice(1);
			if (this.waypoints.length === 0) this.waypoints = [goal.clone().setY(start.y)];
		}
		this.waypointIndex = 0; this.planned = true;
		if (this.waypoints.length > 1 && flatDistance(this.waypoints[0], start) < .35) this.waypointIndex = 1;
	}

	private cancel(): void
	{
		this.character.vehicleEntryInstance = null; this.character.triggerAction('up', false);
	}
}
