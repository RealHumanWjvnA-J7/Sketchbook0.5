import { World } from '../world/World';
import { IUpdatable } from '../interfaces/IUpdatable';
/**
 * Distance-based level of detail.
 *
 * Rendering LOD hides small / distant meshes.
 * Shadow LOD stops distant meshes from casting / receiving shadows.
 * Physics, sky, ocean, checkpoint, character + vehicle visuals are never culled.
 * Original visibility / shadow flags are restored when LOD is disabled.
 */
export declare class LODManager implements IUpdatable {
    updateOrder: number;
    world: World;
    private originals;
    private lodHidden;
    private lodShadowDisabled;
    private lodReceiveDisabled;
    private frameCounter;
    constructor(world: World);
    update(timeStep: number, unscaledTimeStep?: number): void;
    /** Per-client LOD is centred on the local player, never on the render camera. */
    private getFocusPosition;
    private remember;
    private restoreAll;
    private getBoundingRadius;
    private isProtected;
}
