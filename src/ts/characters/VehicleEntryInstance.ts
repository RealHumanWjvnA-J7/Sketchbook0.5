import * as THREE from 'three';
import * as CANNON from 'cannon';
import { VehicleSeat } from '../vehicles/VehicleSeat';
import { Character } from './Character';
import {
	collectFootprints,
	flatDistance,
	footprintSegmentClear,
	Footprint,
	planEntryPath,
	PLAN_MARGIN,
	TIGHT_MARGIN,
} from './VehicleEntryPlanner';

function clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, value)); }

/** Height of the character body centre above the point it stands on (matches EnteringVehicle's 0.53 lift). */
export const CHARACTER_FEET_OFFSET = 0.53;

/**
 * Walks a character to a seat's entry point and starts the enter animation.
 *
 * The route comes from VehicleEntryPlanner (around vehicles, checked against
 * walls). While walking, the next corner is skipped as soon as the character
 * can see past it, speed drops near the door so it doesn't orbit, and when it
 * stalls close to the door it simply enters: the door/enter animations blend
 * the last half metre anyway.
 */
export class VehicleEntryInstance
{
	public character: Character;
	public targetSeat: VehicleSeat;
	public entryPoint: THREE.Object3D;
	public wantsToDrive: boolean = false;
	/** Set once the door / enter animation has started: from then on the states drive the character and this only carries wantsToDrive. */
	public started: boolean = false;

	private waypoints: THREE.Vector3[] = [];
	private waypointIndex: number = 0;
	private plannedGoal: THREE.Vector3 = null;
	private planAge: number = 0;
	private approachTime: number = 0;
	private stallTime: number = 0;
	private stalls: number = 0;
	private marginBoost: number = 0;
	private sampleTime: number = 0;
	private samplePosition: THREE.Vector3 = null;
	private tightFootprints: Footprint[] = [];
	private footprintAge: number = 0;
	private readonly arrivalRadius: number = .3;
	private readonly lenientArrival: number = .8;
	private readonly entryHeightTolerance: number = 2;
	private readonly timeLimit: number = 20;

	constructor(character: Character) { this.character = character; }

	/** Total walking distance from the character to the door, for choosing between seats. */
	public static estimatePathLength(character: Character, entryPoint: THREE.Object3D, targetBody: CANNON.Body): number
	{
		const start = character.position.clone(); start.y -= CHARACTER_FEET_OFFSET;
		const goal = new THREE.Vector3(); entryPoint.getWorldPosition(goal);
		const plan = planEntryPath(character.world?.physicsWorld, start, goal, targetBody, { allowGrid: false });
		return plan.length;
	}

	public update(timeStep: number): void
	{
		if (this.started) return;
		if (this.entryPoint === null || this.entryPoint === undefined || this.targetSeat === null || this.targetSeat === undefined) return;
		const dt = isFinite(timeStep) ? clamp(timeStep, 0, .1) : 0;
		const goal = new THREE.Vector3(); this.entryPoint.getWorldPosition(goal);
		if (!isFinite(goal.x) || !isFinite(goal.y) || !isFinite(goal.z)) return;
		const position = new THREE.Vector3(); this.character.getWorldPosition(position);
		if (!isFinite(position.x) || !isFinite(position.y) || !isFinite(position.z)) return;
		const feet = position.clone(); feet.y -= CHARACTER_FEET_OFFSET;

		// Somebody else got there first.
		if (this.targetSeat.occupiedBy !== null && this.targetSeat.occupiedBy !== undefined && this.targetSeat.occupiedBy !== this.character)
		{
			this.cancel(); return;
		}

		const distance = flatDistance(goal, position);
		const heightOk = Math.abs(goal.y + CHARACTER_FEET_OFFSET - position.y) < this.entryHeightTolerance;
		const canEnter = this.character.charState !== undefined && this.character.charState.canEnterVehicles;
		if (canEnter && heightOk && distance < this.arrivalRadius)
		{
			this.begin(); return;
		}

		this.approachTime += dt;
		if (this.approachTime > this.timeLimit) { this.cancel(); return; }

		// (Re)plan: first frame, when the car has moved, or after a stall.
		this.planAge += dt;
		if (this.plannedGoal === null || (flatDistance(this.plannedGoal, goal) > .45 && this.planAge > .25))
		{
			this.replan(feet, goal);
		}

		// Stall detection on actual movement, not on distance to the goal:
		// walking around a car legitimately moves away from the door for a while.
		this.sampleTime += dt;
		if (this.samplePosition === null) this.samplePosition = position.clone();
		if (this.sampleTime >= .4)
		{
			const moved = flatDistance(position, this.samplePosition);
			if (moved < .18) this.stallTime += this.sampleTime; else this.stallTime = 0;
			this.sampleTime = 0; this.samplePosition.copy(position);
		}
		if (this.stallTime >= .4)
		{
			this.stallTime = 0;
			if (canEnter && heightOk && distance < this.lenientArrival)
			{
				this.begin(); return;
			}
			this.stalls++;
			if (this.stalls >= 6) { this.cancel(); return; }
			this.marginBoost = Math.min(.3, this.marginBoost + .1);
			this.replan(feet, goal);
		}

		// Refresh the cheap shortcut footprints now and then (cars can move).
		this.footprintAge += dt;
		if (this.footprintAge > .5 || this.tightFootprints.length === 0)
		{
			this.footprintAge = 0;
			this.tightFootprints = collectFootprints(this.character.world?.physicsWorld, { x: position.x, z: position.z }, 6, feet.y, TIGHT_MARGIN);
		}

		// Advance along the route: reached the corner, or can already see the next one.
		while (this.waypointIndex < this.waypoints.length - 1)
		{
			const current = this.waypoints[this.waypointIndex];
			const next = this.waypoints[this.waypointIndex + 1];
			const near = flatDistance(current, position);
			if (near < .35 || (near < 1.4 && footprintSegmentClear(position, next, this.tightFootprints))) this.waypointIndex++;
			else break;
		}
		const target = this.waypointIndex < this.waypoints.length ? this.waypoints[this.waypointIndex] : goal;
		const onFinalLeg = this.waypointIndex >= this.waypoints.length - 1;

		let direction = new THREE.Vector3(target.x - position.x, 0, target.z - position.z);
		if (onFinalLeg) direction.set(goal.x - position.x, 0, goal.z - position.z);
		if (direction.lengthSq() < 1e-6) direction.set(goal.x - position.x, 0, goal.z - position.z);
		if (direction.lengthSq() < 1e-6) direction = this.character.orientation.clone();
		direction.normalize();
		this.character.setOrientation(direction);

		// Slow down for the door so the turn radius stays smaller than the miss distance.
		let speed = .85;
		if (onFinalLeg) speed = clamp(distance / 1.1, .5, .85);
		// Don't march off while facing away: turn (almost) on the spot first.
		const facing = this.character.orientation.x * direction.x + this.character.orientation.z * direction.z;
		if (facing < 0) speed = Math.min(speed, .2);
		this.character.setArcadeVelocityTarget(speed);

		// Letting go of a movement key (or the stick) mid-approach must not stop the walk.
		// Pressing one still cancels, in CharacterStateBase.
		if (!this.character.actions.up.isPressed)
		{
			this.character.vehicleEntryInstance = null;
			this.character.triggerAction('up', true);
			this.character.vehicleEntryInstance = this;
		}
	}

	/** Hand over to the door / enter animations. */
	private begin(): void
	{
		this.started = true;
		this.character.setArcadeVelocityTarget(0);
		this.character.enterVehicle(this.targetSeat, this.entryPoint);
	}

	private replan(feet: THREE.Vector3, goal: THREE.Vector3): void
	{
		// Local vehicles have a collision body; multiplayer proxies keep theirs in userData.
		const vehicle = this.targetSeat.vehicle as any;
		const body = (vehicle?.collision || vehicle?.userData?.proxyBody) as CANNON.Body;
		const plan = planEntryPath(this.character.world?.physicsWorld, feet, goal, body, { margin: PLAN_MARGIN + this.marginBoost });
		this.waypoints = plan.waypoints.length > 0 ? plan.waypoints : [goal.clone()];
		this.waypointIndex = 0;
		this.plannedGoal = goal.clone();
		this.planAge = 0;
	}

	private cancel(): void
	{
		this.character.vehicleEntryInstance = null;
		this.character.triggerAction('up', false);
		this.character.setArcadeVelocityTarget(0);
	}
}
