import { World } from '../world/World';
import { IUpdatable } from '../interfaces/IUpdatable';
export declare type SpawnVehicleType = 'car' | 'truck' | 'van' | 'coupe' | 'hatchback' | 'offroad';
/**
 * Car + truck + van spawner.
 *
 * Press B (or the GUI button). An outline shows where a vehicle would spawn;
 * mouse aims; click on the canvas to place. Pointer lock is released.
 * Escape cancels.
 */
export declare class CarSpawner implements IUpdatable {
    updateOrder: number;
    world: World;
    active: boolean;
    vehicleType: SpawnVehicleType;
    private loader;
    private outline;
    private hintElement;
    private canvas;
    private mouseNDC;
    private rayLength;
    private lastGoodTarget;
    constructor(world: World);
    update(timeStep: number): void;
    toggle(): void;
    start(vehicleType?: SpawnVehicleType): void;
    cancel(): void;
    place(): void;
    private finishPlacement;
    private onMouseMove;
    private updateOutline;
    private getAimDirection;
    private getHorizontalCameraForward;
    private getAimTarget;
}
