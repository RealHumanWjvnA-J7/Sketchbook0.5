import { World } from '../world/World';
import { IUpdatable } from '../interfaces/IUpdatable';
/**
 * Car spawner.
 *
 * Press B (or the GUI button). An outline shows where a car would spawn;
 * mouse aims; click on the canvas to place. Pointer lock is released.
 * Escape cancels.
 */
export declare class CarSpawner implements IUpdatable {
    updateOrder: number;
    world: World;
    active: boolean;
    private loader;
    private outline;
    private hintElement;
    private canvas;
    private mouseNDC;
    private rayLength;
    constructor(world: World);
    update(timeStep: number): void;
    toggle(): void;
    start(): void;
    cancel(): void;
    place(): void;
    private finishPlacement;
    private onMouseMove;
    private updateOutline;
    private getAimDirection;
    private getHorizontalCameraForward;
    private getAimTarget;
}
