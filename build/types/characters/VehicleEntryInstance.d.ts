import * as THREE from 'three';
import { VehicleSeat } from '../vehicles/VehicleSeat';
import { Character } from './Character';
export declare class VehicleEntryInstance {
    character: Character;
    targetSeat: VehicleSeat;
    entryPoint: THREE.Object3D;
    wantsToDrive: boolean;
    private waypoints;
    private waypointIndex;
    private lastHorizontalDistance;
    private blockedTime;
    private approachTime;
    private planned;
    private readonly arrivalRadius;
    private readonly directRange;
    private readonly entryHeightTolerance;
    constructor(character: Character);
    update(timeStep: number): void;
    private replan;
    private cancel;
}
