import * as THREE from 'three';
import { VehicleSeat } from '../vehicles/VehicleSeat';
import { Character } from './Character';
export declare class VehicleEntryInstance {
    character: Character;
    targetSeat: VehicleSeat;
    entryPoint: THREE.Object3D;
    wantsToDrive: boolean;
    private blockedTime;
    private lastHorizontalDistance;
    private avoidanceSide;
    private avoidanceSteering;
    private approachTime;
    private readonly arrivalRadius;
    private readonly entryHeightTolerance;
    constructor(character: Character);
    update(timeStep: number): void;
}
