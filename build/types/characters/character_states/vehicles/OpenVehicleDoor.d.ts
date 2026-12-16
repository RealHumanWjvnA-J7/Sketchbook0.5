import * as THREE from 'three';
import { CharacterStateBase } from '../_stateLibrary';
import { Character } from '../../Character';
import { VehicleSeat } from '../../../vehicles/VehicleSeat';
export declare class OpenVehicleDoor extends CharacterStateBase {
    private seat;
    private entryPoint;
    private hasOpenedDoor;
    private startPosition;
    private endPosition;
    private startRotation;
    private endRotation;
    private factorSimluator;
    /** A movement key pressed during the door animation (not one held since before) backs out. */
    private cancelRequested;
    private heldSinceBefore;
    constructor(character: Character, seat: VehicleSeat, entryPoint: THREE.Object3D);
    onInputChange(): void;
    update(timeStep: number): void;
}
