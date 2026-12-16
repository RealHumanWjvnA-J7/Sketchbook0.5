import * as THREE from 'three';
import * as CANNON from 'cannon';
import { VehicleSeat } from '../vehicles/VehicleSeat';
import { Character } from './Character';
/** Height of the character body centre above the point it stands on (matches EnteringVehicle's 0.53 lift). */
export declare const CHARACTER_FEET_OFFSET = 0.53;
/**
 * Walks a character to a seat's entry point and starts the enter animation.
 *
 * The route comes from VehicleEntryPlanner (around vehicles, checked against
 * walls). While walking, the next corner is skipped as soon as the character
 * can see past it, speed drops near the door so it doesn't orbit, and when it
 * stalls close to the door it simply enters: the door/enter animations blend
 * the last half metre anyway.
 */
export declare class VehicleEntryInstance {
    character: Character;
    targetSeat: VehicleSeat;
    entryPoint: THREE.Object3D;
    wantsToDrive: boolean;
    /** Set once the door / enter animation has started: from then on the states drive the character and this only carries wantsToDrive. */
    started: boolean;
    private waypoints;
    private waypointIndex;
    private plannedGoal;
    private planAge;
    private approachTime;
    private stallTime;
    private stalls;
    private marginBoost;
    private sampleTime;
    private samplePosition;
    private tightFootprints;
    private footprintAge;
    private readonly arrivalRadius;
    private readonly lenientArrival;
    private readonly entryHeightTolerance;
    private readonly timeLimit;
    constructor(character: Character);
    /** Total walking distance from the character to the door, for choosing between seats. */
    static estimatePathLength(character: Character, entryPoint: THREE.Object3D, targetBody: CANNON.Body): number;
    update(timeStep: number): void;
    /** Hand over to the door / enter animations. */
    private begin;
    private replan;
    private cancel;
}
