import * as THREE from 'three';
import * as CANNON from 'cannon';
import { CameraOperator } from '../core/CameraOperator';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass';
import { FrameCounter } from '../core/FrameCounter';
import { SketchbookGUI } from '../core/SketchbookGUI';
import { CannonDebugRenderer } from '../../lib/cannon/CannonDebugRenderer';
import { InputManager } from '../core/InputManager';
import { LoadingManager } from '../core/LoadingManager';
import { InfoStack } from '../core/InfoStack';
import { IWorldEntity } from '../interfaces/IWorldEntity';
import { IUpdatable } from '../interfaces/IUpdatable';
import { Character } from '../characters/Character';
import { Path } from './Path';
import { Vehicle } from '../vehicles/Vehicle';
import { Scenario } from './Scenario';
import { Sky } from './Sky';
import { RaceManager } from '../game/RaceManager';
import { CarSpawner } from '../game/CarSpawner';
import { LODManager } from '../game/LODManager';
import { NetworkManager } from '../net/NetworkManager';
import { MenuManager } from '../ui/MenuManager';
export declare class World {
    renderer: THREE.WebGLRenderer;
    camera: THREE.PerspectiveCamera;
    composer: any;
    stats: FrameCounter;
    graphicsWorld: THREE.Scene;
    sky: Sky;
    physicsWorld: CANNON.World;
    parallelPairs: any[];
    physicsFrameRate: number;
    physicsFrameTime: number;
    physicsMaxPrediction: number;
    clock: THREE.Clock;
    renderDelta: number;
    logicDelta: number;
    requestDelta: number;
    sinceLastFrame: number;
    justRendered: boolean;
    params: any;
    inputManager: InputManager;
    cameraOperator: CameraOperator;
    timeScaleTarget: number;
    console: InfoStack;
    cannonDebugRenderer: CannonDebugRenderer;
    fxaaPass: ShaderPass;
    bloomPass: UnrealBloomPass;
    raceManager: RaceManager;
    carSpawner: CarSpawner;
    lodManager: LODManager;
    networkManager: NetworkManager;
    menuManager: MenuManager;
    gui: SketchbookGUI;
    scenarios: Scenario[];
    characters: Character[];
    vehicles: Vehicle[];
    paths: Path[];
    scenarioGUIFolder: any;
    updatables: IUpdatable[];
    menuVisible: boolean;
    private lastScenarioID;
    private menuRenderAt;
    /** Id of the map that was launched last (undefined before the first one). */
    get currentScenarioID(): string;
    private dayNightPhase;
    private frameChannel;
    private shadowLastUpdate;
    private lowPowerSnapshot;
    private dynamicResolutionScale;
    private dynamicResolutionFrames;
    private dynamicResolutionElapsed;
    private dynamicResolutionGoodSeconds;
    private dynamicResolutionCheck;
    private dynamicResolutionCooldown;
    constructor(worldScenePath?: any);
    update(timeStep: number, unscaledTimeStep: number): void;
    updatePhysics(timeStep: number): void;
    private repairNonFiniteBodies;
    isOutOfBounds(position: CANNON.Vec3): boolean;
    /** XZ triangles of the ocean surface (ax, az, bx, bz, cx, cz per triangle). */
    private oceanTriangles;
    private addOceanFootprint;
    /** True where the ocean surface (or its edge, within 3 m) is above this XZ point. */
    isOverOcean(x: number, z: number): boolean;
    private oceanCovers;
    outOfBoundsRespawn(body: CANNON.Body, position?: CANNON.Vec3): void;
    /**
     * Rendering loop.
     * Implements fps limiter and frame-skipping
     * Calls world's "update" function before rendering.
     * @param {World} world
     */
    render(world: World): void;
    /**
     * Schedules the next rendering tick.
     * V-Sync on: align frames to the display refresh via requestAnimationFrame.
     * V-Sync off: render as soon as possible (no vsync-aligned pacing).
     * Note: browser/hardware vsync can't always be disabled from web content.
     */
    private scheduleNextFrame;
    setTimeScale(value: number): void;
    add(worldEntity: IWorldEntity): void;
    registerUpdatable(registree: IUpdatable): void;
    remove(worldEntity: IWorldEntity): void;
    unregisterUpdatable(registree: IUpdatable): void;
    loadScene(loadingManager: LoadingManager, gltf: any): void;
    launchScenario(scenarioID: string, loadingManager?: LoadingManager): void;
    restartScenario(): void;
    clearEntities(): void;
    setDebugPhysics(enabled: boolean): void;
    setDebugFPS(enabled: boolean): void;
    applyPlayerVehicleCollisions(enabled?: boolean): void;
    toggleMenu(): void;
    setMenuVisible(visible: boolean): void;
    /** Key hints in the bottom-right corner for whatever the player controls right now. */
    updateControls(controls: {
        keys: string[];
        desc: string;
    }[]): void;
    applyControlHints(): void;
    private generateHTML;
    private createParamsGUI;
    applyRestoredSettings(): void;
    setShadowsEnabled(enabled: boolean): void;
    setShadowMapSize(size: number): void;
    private getLightLeakLevel;
    private effectiveShadowBias;
    private effectiveShadowNormalBias;
    private effectiveShadowRadius;
    setLightLeakFix(value: any): void;
    private applyLightLeakFix;
    setShadowBias(value: number): void;
    setShadowNormalBias(value: number): void;
    setShadowRadius(value: number): void;
    setShadowDistance(value: number): void;
    setShadowLightIntensity(value: number): void;
    getRenderPixelRatio(): number;
    setRenderScale(value: number): void;
    setLowPowerMode(enabled: boolean): void;
    private static readonly lowPowerSnapshotKey;
    private static readLowPowerSnapshot;
    /**
     * Dynamic resolution: lowers the render resolution (on top of Render_Scale) while the
     * frame rate stays under ~45 fps and raises it again once there is headroom. A drop that
     * does not raise the frame rate (CPU-bound, or the browser caps fps on battery) is undone.
     */
    updateDynamicResolution(frameSeconds: number): void;
    /**
     * First-run guess: Chromebooks, software / mobile GPUs and very small machines.
     */
    private detectLowPowerDevice;
    applyShadowSettings(): void;
}
