import * as CANNON from 'cannon';
import { Vehicle } from './Vehicle';
import { IControllable } from '../interfaces/IControllable';
import { EntityType } from '../enums/EntityType';
export declare class Car extends Vehicle implements IControllable {
    entityType: EntityType;
    drive: string;
    engineForce: number;
    maxSpeedScale: number;
    controllerSteering: number;
    get speed(): number;
    private _speed;
    private steeringWheel;
    private airSpinTimer;
    private steeringSimulator;
    private gear;
    private shiftTimer;
    private timeToShift;
    private canTiltForwards;
    private characterWantsToExit;
    /** Whether the player was already braking when they asked to get out (so we don't release their brake). */
    private brakeHeldByPlayer;
    constructor(gltf: any, handlingSetup?: any);
    noDirectionPressed(): boolean;
    update(timeStep: number): void;
    /** Reset car upright in place (no automatic flip recovery). */
    /** Lift the chassis vertically when at least one wheel is on the ground. */
    jumpVehicle(jumpSpeed?: number): void;
    resetFlip(): void;
    shiftUp(): void;
    shiftDown(): void;
    physicsPreStep(body: CANNON.Body, car: Car): void;
    resetControls(): void;
    onInputChange(): void;
    inputReceiverInit(): void;
    readCarData(gltf: any): void;
}
