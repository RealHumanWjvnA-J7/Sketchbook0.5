import * as THREE from 'three';
import * as CANNON from 'cannon';
import Swal from 'sweetalert2';
import * as $ from 'jquery';

import { CameraOperator } from '../core/CameraOperator';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass';
import { FXAAShader  } from 'three/examples/jsm/shaders/FXAAShader';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass';

import { Detector } from '../../lib/utils/Detector';
import { FrameCounter } from '../core/FrameCounter';
import { SketchbookGUI } from '../core/SketchbookGUI';
import { CannonDebugRenderer } from '../../lib/cannon/CannonDebugRenderer';
import * as _ from 'lodash';

import { InputManager } from '../core/InputManager';
import * as Utils from '../core/FunctionLibrary';
import { LoadingManager } from '../core/LoadingManager';
import { InfoStack } from '../core/InfoStack';
import { UIManager } from '../core/UIManager';
import { IWorldEntity } from '../interfaces/IWorldEntity';
import { IUpdatable } from '../interfaces/IUpdatable';
import { EntityType } from '../enums/EntityType';
import { Character } from '../characters/Character';
import { Path } from './Path';
import { CollisionGroups } from '../enums/CollisionGroups';
import { BoxCollider } from '../physics/colliders/BoxCollider';
import { TrimeshCollider } from '../physics/colliders/TrimeshCollider';
import { Vehicle } from '../vehicles/Vehicle';
import { Scenario } from './Scenario';
import { Sky } from './Sky';
import { Ocean } from './Ocean';
import { RaceManager } from '../game/RaceManager';
import { CarSpawner } from '../game/CarSpawner';
import { LODManager } from '../game/LODManager';
import { NetworkManager } from '../net/NetworkManager';
import { MenuManager } from '../ui/MenuManager';

function finiteVector(vector: any): boolean
{
	return vector !== undefined && vector !== null &&
		isFinite(vector.x) && isFinite(vector.y) && isFinite(vector.z);
}

function finiteQuaternion(quaternion: any): boolean
{
	if (quaternion === undefined || quaternion === null) return false;
	if (!isFinite(quaternion.x) || !isFinite(quaternion.y) || !isFinite(quaternion.z) || !isFinite(quaternion.w)) return false;
	const lengthSq = quaternion.x * quaternion.x + quaternion.y * quaternion.y + quaternion.z * quaternion.z + quaternion.w * quaternion.w;
	return lengthSq > 0.000001;
}

function copyFiniteVector(target: CANNON.Vec3, preferred: CANNON.Vec3, fallback: CANNON.Vec3): void
{
	if (finiteVector(preferred)) target.copy(preferred);
	else if (finiteVector(fallback)) target.copy(fallback);
	else target.setZero();
}

function copyFiniteQuaternion(target: CANNON.Quaternion, preferred: CANNON.Quaternion, fallback: CANNON.Quaternion): void
{
	if (finiteQuaternion(preferred)) target.copy(preferred);
	else if (finiteQuaternion(fallback)) target.copy(fallback);
	else target.set(0, 0, 0, 1);
	target.normalize();
}

export class World
{
	public renderer: THREE.WebGLRenderer;
	public camera: THREE.PerspectiveCamera;
	public composer: any;
	public stats: FrameCounter;
	public graphicsWorld: THREE.Scene;
	public sky: Sky;
	public physicsWorld: CANNON.World;
	public parallelPairs: any[];
	public physicsFrameRate: number;
	public physicsFrameTime: number;
	public physicsMaxPrediction: number;
	public clock: THREE.Clock;
	public renderDelta: number;
	public logicDelta: number;
	public requestDelta: number;
	public sinceLastFrame: number;
	public justRendered: boolean;
	public params: any;
	public inputManager: InputManager;
	public cameraOperator: CameraOperator;
	public timeScaleTarget: number = 1;
	public console: InfoStack;
	public cannonDebugRenderer: CannonDebugRenderer;
	public fxaaPass: ShaderPass;
	public bloomPass: UnrealBloomPass;
	public raceManager: RaceManager;
	public carSpawner: CarSpawner;
	public lodManager: LODManager;
	public networkManager: NetworkManager;
	public menuManager: MenuManager;
	public gui: SketchbookGUI;
	public scenarios: Scenario[] = [];
	public characters: Character[] = [];
	public vehicles: Vehicle[] = [];
	public paths: Path[] = [];
	public scenarioGUIFolder: any;
	public updatables: IUpdatable[] = [];
	public menuVisible: boolean = true;

	private lastScenarioID: string;
	private dayNightPhase: number = 0;
	private frameChannel: MessageChannel = null;
	private shadowLastUpdate: number = 0;
	private lowPowerSnapshot: any = null;
	private dynamicResolutionScale: number = 1;
	private dynamicResolutionFrames: number = 0;
	private dynamicResolutionElapsed: number = 0;
	private dynamicResolutionGoodSeconds: number = 0;
	private dynamicResolutionCheck: { scale: number, fps: number } = null;
	private dynamicResolutionCooldown: number = 0;

	constructor(worldScenePath?: any)
	{
		const scope = this;

		// WebGL not supported
		if (!Detector.webgl)
		{
			Swal.fire({
				icon: 'warning',
				title: 'WebGL compatibility',
				text: 'This browser doesn\'t seem to have the required WebGL capabilities. The application may not work correctly.',
				footer: '<a href="https://get.webgl.org/" target="_blank">Click here for more information</a>',
				showConfirmButton: false,
				buttonsStyling: false
			});
		}

		// Renderer
		this.renderer = new THREE.WebGLRenderer();
		this.renderer.setPixelRatio(window.devicePixelRatio);
		this.renderer.setSize(window.innerWidth, window.innerHeight);
		this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
		this.renderer.toneMappingExposure = 1.0;
		this.renderer.shadowMap.enabled = true;
		this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

		this.generateHTML();

		// H hides / shows the menus; T toggles chat (keep canvas + HUD)
		document.addEventListener('keydown', (event: KeyboardEvent) =>
		{
			if (this.inputManager !== undefined && this.inputManager.isUiInputBlocked(event)) return;

			if (event.code === 'KeyH' && !event.repeat)
			{
				event.preventDefault();
				if (event.shiftKey && this.menuManager !== undefined) this.menuManager.showMenu();
				else this.toggleMenu();
			}
			else if (event.code === 'KeyT' && !event.repeat)
			{
				event.preventDefault();
				this.menuManager?.toggleChat();
			}
		});

		// Auto window resize
		function onWindowResize(): void
		{
			const renderPixelRatio = scope.getRenderPixelRatio();
			scope.camera.aspect = window.innerWidth / window.innerHeight;
			scope.camera.updateProjectionMatrix();
			scope.renderer.setPixelRatio(renderPixelRatio);
			scope.renderer.setSize(window.innerWidth, window.innerHeight);
			fxaaPass.uniforms['resolution'].value.set(1 / (window.innerWidth * renderPixelRatio), 1 / (window.innerHeight * renderPixelRatio));
			// EffectComposer multiplies by its own pixel ratio: pass CSS pixels, not device pixels
			scope.composer.setPixelRatio(renderPixelRatio);
			scope.composer.setSize(window.innerWidth, window.innerHeight);
		}
		window.addEventListener('resize', onWindowResize, false);

		// Three.js scene
		this.graphicsWorld = new THREE.Scene();
		this.camera = new THREE.PerspectiveCamera(80, window.innerWidth / window.innerHeight, 0.1, 1010);

		// Passes
		let renderPass = new RenderPass( this.graphicsWorld, this.camera );
		let fxaaPass = new ShaderPass( FXAAShader );

		// FXAA
		let pixelRatio = this.renderer.getPixelRatio();
		fxaaPass.material['uniforms'].resolution.value.x = 1 / ( window.innerWidth * pixelRatio );
		fxaaPass.material['uniforms'].resolution.value.y = 1 / ( window.innerHeight * pixelRatio );

		// Bloom
		let bloomPass = new UnrealBloomPass(
			new THREE.Vector2( window.innerWidth, window.innerHeight ),
			0.25,	// strength
			0.4,	// radius
			0.4	// threshold
		);
		bloomPass.enabled = false;

		// Composer. Its render target must have a stencil buffer: without one three.js gives it a
		// 16-bit depth buffer (DEPTH_COMPONENT16), which with the 0.1 m near plane can't separate
		// surfaces a few metres apart at a few hundred metres, so distant roads, coastlines and
		// overlapping surfaces break up into lines. With a stencil buffer it is 24-bit depth.
		const composerSize = this.renderer.getSize(new THREE.Vector2());
		const composerPixelRatio = this.renderer.getPixelRatio();
		const composerTarget = new THREE.WebGLRenderTarget(composerSize.x * composerPixelRatio, composerSize.y * composerPixelRatio, {
			minFilter: THREE.LinearFilter,
			magFilter: THREE.LinearFilter,
			format: THREE.RGBAFormat,
			stencilBuffer: true
		});
		composerTarget.texture.name = 'EffectComposer.rt1';
		this.composer = new EffectComposer( this.renderer, composerTarget );
		this.composer.addPass( renderPass );
		this.composer.addPass( bloomPass );
		this.composer.addPass( fxaaPass );
		this.composer.setPixelRatio(composerPixelRatio);
		this.composer.setSize(composerSize.x, composerSize.y);

		this.fxaaPass = fxaaPass;
		this.bloomPass = bloomPass;

		// Physics
		this.physicsWorld = new CANNON.World();
		this.physicsWorld.gravity.set(0, -9.81, 0);
		this.physicsWorld.broadphase = new CANNON.SAPBroadphase(this.physicsWorld);
		// Pair bodies by their bounding boxes, not bounding spheres: a long, flat collider
		// (road, terrain, bridge) has a huge sphere but a thin box.
		this.physicsWorld.broadphase.useBoundingBoxes = true;
		this.physicsWorld.solver.iterations = 20;
		this.physicsWorld.allowSleep = true;

		this.parallelPairs = [];
		this.physicsFrameRate = 60;
		this.physicsFrameTime = 1 / this.physicsFrameRate;
		this.physicsMaxPrediction = this.physicsFrameRate * 4;

		// RenderLoop
		this.clock = new THREE.Clock();
		this.renderDelta = 0;
		this.logicDelta = 0;
		this.sinceLastFrame = 0;
		this.justRendered = false;

		// Stats (FPS, Frame time, Memory)
		this.stats = new FrameCounter();
		// Create right panel GUI
		this.createParamsGUI(scope);

		// Initialization
		this.inputManager = new InputManager(this, this.renderer.domElement);
		this.cameraOperator = new CameraOperator(this, this.camera, this.params.Mouse_Sensitivity);
		this.sky = new Sky(this);
		this.applyShadowSettings();
		this.applyRestoredSettings();
		this.applyPlayerVehicleCollisions();

		// In-game console messages
		this.console = new InfoStack();
		this.registerUpdatable(this.console);

		// Race mode (checkpoints, laps, positions, standings) for race scenarios
		this.raceManager = new RaceManager(this);
		this.registerUpdatable(this.raceManager);

		// Car spawner (B / GUI): placement outline + spawn, mouse unlock
		this.carSpawner = new CarSpawner(this);
		this.registerUpdatable(this.carSpawner);

		// Distance-based rendering + shadow LOD
		this.lodManager = new LODManager(this);
		this.registerUpdatable(this.lodManager);

		// Accounts, lobbies, chat, voice + main menu
		this.networkManager = new NetworkManager(this);
		this.registerUpdatable(this.networkManager);
		this.stats.networkMetricsProvider = () => this.networkManager.getNetworkMetrics();
		this.menuManager = new MenuManager(this, this.networkManager);
		
		// Load scene if path is supplied
		if (worldScenePath !== undefined)
		{
			let loadingManager = new LoadingManager(this);
			loadingManager.onFinishedCallback = () =>
			{
				this.update(1, 1);
				this.setTimeScale(0);
				UIManager.setUserInterfaceVisible(true);
				this.menuManager.showMainMenu();
			};
			loadingManager.loadGLTF(worldScenePath, (gltf) =>
				{
					this.loadScene(loadingManager, gltf);
				}
			);
		}
		else
		{
			UIManager.setUserInterfaceVisible(true);
			UIManager.setLoadingScreenVisible(false);
			this.setTimeScale(0);
			this.menuManager.showMainMenu();
		}

		this.render(this);
	}

	// Update
	// Handles all logic updates.
	public update(timeStep: number, unscaledTimeStep: number): void
	{
		this.updatePhysics(timeStep);

		// Update registred objects
		this.updatables.forEach((entity) => {
			entity.update(timeStep, unscaledTimeStep);
		});

		// Lerp time scale without allowing a single invalid value to stick forever.
		const currentTimeScale = isFinite(this.params.Time_Scale) ? this.params.Time_Scale : 1;
		const targetTimeScale = isFinite(this.timeScaleTarget) ? THREE.MathUtils.clamp(this.timeScaleTarget, 0, 8) : 1;
		this.params.Time_Scale = THREE.MathUtils.clamp(THREE.MathUtils.lerp(currentTimeScale, targetTimeScale, 0.2), 0, 8);

		// Optional day / night cycle
		if (this.params.Day_Night_Cycle && this.sky !== undefined)
		{
			const cycleSpeed = this.params.Day_Night_Speed || 0.5;	// full cycles per minute
			this.dayNightPhase += timeStep * cycleSpeed * (Math.PI * 2 / 60);

			const elevation = 55 + 45 * Math.sin(this.dayNightPhase);
			this.sky.phi = THREE.MathUtils.clamp(elevation, 5, 175);
			this.sky.theta = (this.sky.theta + timeStep * 8) % 360;

			// Keep GUI sliders in sync
			this.params.Sun_Elevation = this.sky.phi;
			this.params.Sun_Rotation = this.sky.theta;
		}

		// Physics debug
		if (this.params.Debug_Physics) this.cannonDebugRenderer.update();
	}

	public updatePhysics(timeStep: number): void
	{
		// Never let a bad frame delta poison Cannon's accumulator or every body.
		const rawTimeStep = isFinite(timeStep) ? timeStep : 0;
		const safeTimeStep = THREE.MathUtils.clamp(rawTimeStep, 0, this.physicsFrameTime * 4);
		const physicsWorldAny = this.physicsWorld as any;
		if (!isFinite(physicsWorldAny.accumulator)) physicsWorldAny.accumulator = 0;
		if (!isFinite(physicsWorldAny.time)) physicsWorldAny.time = 0;

		this.repairNonFiniteBodies();

		// Step the physics world
		this.physicsWorld.step(this.physicsFrameTime, safeTimeStep, this.physicsMaxPrediction);
		this.repairNonFiniteBodies();

		this.characters.forEach((char) => {
			// Seated characters are carried by their vehicle; respawning their detached
			// capsule here would fight the vehicle attachment.
			if (char.occupyingSeat !== null && char.occupyingSeat !== undefined) return;
			if (this.isOutOfBounds(char.characterCapsule.body.position))
			{
				this.outOfBoundsRespawn(char.characterCapsule.body);
			}
		});

		this.vehicles.forEach((vehicle) => {
			if (!this.isOutOfBounds(vehicle.rayCastVehicle.chassisBody.position)) return;

			let respawnPosition: CANNON.Vec3 = undefined;
			const spawnPoint = vehicle.spawnPoint;
			if (spawnPoint !== null && spawnPoint !== undefined)
			{
				try
				{
					let worldPos = new THREE.Vector3();
					spawnPoint.getWorldPosition(worldPos);
					if (isFinite(worldPos.x) && isFinite(worldPos.y) && isFinite(worldPos.z))
					{
						worldPos.y += 1;
						respawnPosition = Utils.cannonVector(worldPos);
					}
				}
				catch (e) { respawnPosition = undefined; }
			}
			if (respawnPosition === undefined)
			{
				// Shared/transferred vehicles may have no spawn point. Recover above
				// the water at the same XZ instead of throwing every physics step.
				const current = vehicle.rayCastVehicle.chassisBody.position;
				respawnPosition = new CANNON.Vec3(
					isFinite(current.x) ? THREE.MathUtils.clamp(current.x, -500, 700) : 0,
					17,
					isFinite(current.z) ? THREE.MathUtils.clamp(current.z, -460, 460) : 0
				);
			}
			this.outOfBoundsRespawn(vehicle.rayCastVehicle.chassisBody, respawnPosition);
		});
	}

	private repairNonFiniteBodies(): boolean
	{
		let repaired = false;

		for (const body of this.physicsWorld.bodies)
		{
			if (body === null || body === undefined) continue;

			if (!finiteVector(body.position))
			{
				copyFiniteVector(body.position, body.previousPosition, (body as any).initPosition);
				repaired = true;
			}
			if (!finiteVector(body.previousPosition))
			{
				copyFiniteVector(body.previousPosition, body.position, (body as any).initPosition);
				repaired = true;
			}
			if (!finiteVector(body.interpolatedPosition))
			{
				copyFiniteVector(body.interpolatedPosition, body.position, (body as any).initPosition);
				repaired = true;
			}
			if (!finiteVector(body.velocity)) { body.velocity.setZero(); repaired = true; }
			if (!finiteVector(body.angularVelocity)) { body.angularVelocity.setZero(); repaired = true; }
			if (!finiteVector(body.force)) { body.force.setZero(); repaired = true; }
			if (!finiteVector(body.torque)) { body.torque.setZero(); repaired = true; }

			if (!finiteQuaternion(body.quaternion))
			{
				copyFiniteQuaternion(body.quaternion, (body as any).previousQuaternion, (body as any).initQuaternion);
				repaired = true;
			}
			if (!finiteQuaternion((body as any).previousQuaternion))
			{
				copyFiniteQuaternion((body as any).previousQuaternion, body.quaternion, (body as any).initQuaternion);
				repaired = true;
			}
			if (!finiteQuaternion(body.interpolatedQuaternion))
			{
				copyFiniteQuaternion(body.interpolatedQuaternion, body.quaternion, (body as any).initQuaternion);
				repaired = true;
			}
		}

		if (repaired)
		{
			// Discard contacts generated from an already invalid state.
			const physicsWorldAny = this.physicsWorld as any;
			if (Array.isArray(physicsWorldAny.contacts)) physicsWorldAny.contacts = [];
		}

		return repaired;
	}

	public isOutOfBounds(position: CANNON.Vec3): boolean
	{
		if (!finiteVector(position)) return true;

		const seaLevel = 14.989;
		// Expanded areas (Harbor/Port/Wildwood) extend beyond the original XZ bounds.
		const outsideWorld = position.x < -520 || position.x > 700 || position.z < -460 || position.z > 460;
		// Recover promptly once submerged instead of sinking to y<=0.107, but only where
		// there is water: the ocean has a hole under the main platform, whose tunnels and
		// sunken track sections sit below sea level and are dry.
		if (position.y < seaLevel - 2 && this.isOverOcean(position.x, position.z)) return true;
		if (position.y < seaLevel && outsideWorld) return true;
		return position.y < 0.107;
	}

	/** XZ triangles of the ocean surface (ax, az, bx, bz, cx, cz per triangle). */
	private oceanTriangles: number[] = [];

	private addOceanFootprint(mesh: THREE.Mesh): void
	{
		const geometry = mesh.geometry as THREE.BufferGeometry;
		const position = geometry?.attributes?.position;
		if (position === undefined) return;
		mesh.updateWorldMatrix(true, false);
		const index = geometry.index;
		const count = index !== null ? index.count : position.count;
		const point = new THREE.Vector3();
		for (let i = 0; i + 2 < count; i += 3)
		{
			for (let k = 0; k < 3; k++)
			{
				const vertex = index !== null ? index.getX(i + k) : i + k;
				point.set(position.getX(vertex), position.getY(vertex), position.getZ(vertex)).applyMatrix4(mesh.matrixWorld);
				this.oceanTriangles.push(point.x, point.z);
			}
		}
	}

	/** True where the ocean surface (or its edge, within 3 m) is above this XZ point. */
	public isOverOcean(x: number, z: number): boolean
	{
		if (this.oceanTriangles.length === 0) return true;	// no ocean data: treat everything as sea, as before
		const margin = 3;
		return this.oceanCovers(x, z) || this.oceanCovers(x + margin, z) || this.oceanCovers(x - margin, z)
			|| this.oceanCovers(x, z + margin) || this.oceanCovers(x, z - margin);
	}

	private oceanCovers(x: number, z: number): boolean
	{
		const t = this.oceanTriangles;
		for (let i = 0; i < t.length; i += 6)
		{
			const d1 = (x - t[i + 2]) * (t[i + 1] - t[i + 3]) - (t[i] - t[i + 2]) * (z - t[i + 3]);
			const d2 = (x - t[i + 4]) * (t[i + 3] - t[i + 5]) - (t[i + 2] - t[i + 4]) * (z - t[i + 5]);
			const d3 = (x - t[i]) * (t[i + 5] - t[i + 1]) - (t[i + 4] - t[i]) * (z - t[i + 1]);
			const negative = d1 < 0 || d2 < 0 || d3 < 0;
			const positive = d1 > 0 || d2 > 0 || d3 > 0;
			if (!(negative && positive)) return true;
		}
		return false;
	}

	public outOfBoundsRespawn(body: CANNON.Body, position?: CANNON.Vec3): void
	{
		let newPos = position !== undefined && finiteVector(position) ? position : new CANNON.Vec3(0, 16, 0);
		let newQuat = new CANNON.Quaternion(0, 0, 0, 1);

		body.position.copy(newPos);
		body.previousPosition.copy(newPos);
		body.interpolatedPosition.copy(newPos);
		body.quaternion.copy(newQuat);
		(body as any).previousQuaternion.copy(newQuat);
		body.interpolatedQuaternion.copy(newQuat);
		body.velocity.setZero();
		body.angularVelocity.setZero();
		body.force.setZero();
		body.torque.setZero();
		body.aabbNeedsUpdate = true;
		body.allowSleep = false;
		body.wakeUp();
	}

	/**
	 * Rendering loop.
	 * Implements fps limiter and frame-skipping
	 * Calls world's "update" function before rendering.
	 * @param {World} world 
	 */
	public render(world: World): void
	{
		this.requestDelta = this.clock.getDelta();

		this.scheduleNextFrame(world);

		// Getting timeStep. Bad frames / background tabs must not create negative,
		// infinite, or enormous simulation steps.
		const rawTimeStep = this.requestDelta + this.renderDelta + this.logicDelta;
		let unscaledTimeStep = isFinite(rawTimeStep) ? THREE.MathUtils.clamp(rawTimeStep, 0, 0.1) : 0;
		const timeScale = isFinite(this.params.Time_Scale) ? THREE.MathUtils.clamp(this.params.Time_Scale, 0, 8) : 1;
		let timeStep = unscaledTimeStep * timeScale;
		timeStep = THREE.MathUtils.clamp(timeStep, 0, 1 / 30);    // min 30 fps

		// Logic
		world.update(timeStep, unscaledTimeStep);
		this.updateDynamicResolution(unscaledTimeStep);

		// Measuring logic time
		this.logicDelta = this.clock.getDelta();

		// Frame limiting
		let interval = 1 / 60;
		this.sinceLastFrame += this.requestDelta + this.renderDelta + this.logicDelta;
		this.sinceLastFrame %= interval;

		// Stats end
		this.stats.end();
		this.stats.begin();

		// Main menu covers the game; don't render the world behind it.
		if (this.menuManager !== undefined && this.menuManager.visible)
		{
			this.renderDelta = this.clock.getDelta();
			return;
		}

		// Actual rendering with FXAA / Bloom switches
		if (this.fxaaPass !== undefined) this.fxaaPass.enabled = this.params.FXAA;
		if (this.bloomPass !== undefined)
		{
			this.bloomPass.enabled = this.params.Bloom;
			this.bloomPass.strength = THREE.MathUtils.clamp(this.params.Bloom_Strength || 0, 0, 0.45);
		}

		if (this.params.FXAA || this.params.Bloom) this.composer.render();
		else this.renderer.render(this.graphicsWorld, this.camera);

		// Measuring render time
		this.renderDelta = this.clock.getDelta();
	}

	/**
	 * Schedules the next rendering tick.
	 * V-Sync on: align frames to the display refresh via requestAnimationFrame.
	 * V-Sync off: render as soon as possible (no vsync-aligned pacing).
	 * Note: browser/hardware vsync can't always be disabled from web content.
	 */
	private scheduleNextFrame(world: World): void
	{
		if (this.params.VSync === false)
		{
			// MessageChannel avoids browser timer clamping (~4 ms for setTimeout).
			// Rendering itself remains subject to GPU / browser compositing limits;
			// hardware vsync can't always be disabled from web content.
			if (this.frameChannel === null || this.frameChannel === undefined) this.frameChannel = new MessageChannel();
			this.frameChannel.port1.onmessage = () =>
			{
				world.render(world);
			};
			this.frameChannel.port2.postMessage(0);
		}
		else
		{
			requestAnimationFrame(() =>
			{
				world.render(world);
			});
		}
	}

	public setTimeScale(value: number): void
	{
		const safeValue = isFinite(value) ? THREE.MathUtils.clamp(value, 0, 8) : 0;
		this.params.Time_Scale = safeValue;
		this.timeScaleTarget = safeValue;
	}

	public add(worldEntity: IWorldEntity): void
	{
		worldEntity.addToWorld(this);
		this.registerUpdatable(worldEntity);

		const on = this.params.Player_Vehicle_Collisions !== false;
		if (worldEntity instanceof Character) worldEntity.applyPlayerCollisionFilter(on);
		if (worldEntity instanceof Vehicle) worldEntity.applyPlayerCollisionFilter(on);
	}

	public registerUpdatable(registree: IUpdatable): void
	{
		this.updatables.push(registree);
		this.updatables.sort((a, b) => (a.updateOrder > b.updateOrder) ? 1 : -1);
	}

	public remove(worldEntity: IWorldEntity): void
	{
		worldEntity.removeFromWorld(this);
		this.unregisterUpdatable(worldEntity);
	}

	public unregisterUpdatable(registree: IUpdatable): void
	{
		_.pull(this.updatables, registree);
	}

	public loadScene(loadingManager: LoadingManager, gltf: any): void
	{
		gltf.scene.updateMatrixWorld(true);

		gltf.scene.traverse((child) => {
			if (child.hasOwnProperty('userData'))
			{
				if (child.type === 'Mesh')
				{
					// Decals (glTF material extras "decal"): thin overlays such as road strips and
					// windows that sit a few cm above another surface. Read before the material is
					// replaced below.
					const isDecal = child.material.userData !== undefined && !!child.material.userData.decal;

					Utils.setupMeshProperties(child);
					this.sky.csm.setupMaterial(child.material);

					if (isDecal)
					{
						// Without this they z-fight with the surface below at a distance (the depth
						// buffer can't separate 10 cm at a few hundred metres) and break into lines.
						child.material.polygonOffset = true;
						child.material.polygonOffsetFactor = -1;
						child.material.polygonOffsetUnits = -4;
						child.castShadow = false;
					}

					if (child.material.name === 'ocean')
					{
						this.registerUpdatable(new Ocean(child, this));
						this.addOceanFootprint(child);
					}
				}

				if (child.userData.hasOwnProperty('data'))
				{
					if (child.userData.data === 'physics')
					{
						if (child.userData.hasOwnProperty('type')) 
						{
							// Convex doesn't work! Stick to boxes!
							if (child.userData.type === 'box')
							{
								child.updateWorldMatrix(true, false);
								const worldPosition = new THREE.Vector3();
								const worldQuaternion = new THREE.Quaternion();
								const worldScale = new THREE.Vector3();
								child.matrixWorld.decompose(worldPosition, worldQuaternion, worldScale);
								let phys = new BoxCollider({size: worldScale});
								phys.body.position.copy(Utils.cannonVector(worldPosition));
								phys.body.quaternion.copy(Utils.cannonQuat(worldQuaternion));
								phys.body.computeAABB();

								phys.body.shapes.forEach((shape) => {
									shape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;
								});

								this.physicsWorld.addBody(phys.body);
							}
							else if (child.userData.type === 'trimesh')
							{
								let phys = new TrimeshCollider(child, {});
								phys.bodies.forEach((body) => this.physicsWorld.addBody(body));
							}

							child.visible = false;
						}
					}

					if (child.userData.data === 'path')
					{
						this.paths.push(new Path(child));
					}

					if (child.userData.data === 'scenario')
					{
						this.scenarios.push(new Scenario(child, this));
					}
				}
			}
		});

		this.graphicsWorld.add(gltf.scene);
		this.graphicsWorld.updateMatrixWorld(true);

		// Launch default scenario
		let defaultScenarioID: string;
		for (const scenario of this.scenarios) {
			if (scenario.default) {
				defaultScenarioID = scenario.id;
				break;
			}
		}
		if (defaultScenarioID !== undefined) this.launchScenario(defaultScenarioID, loadingManager);
	}
	
	public launchScenario(scenarioID: string, loadingManager?: LoadingManager): void
	{
		this.lastScenarioID = scenarioID;

		this.clearEntities();

		// Launch default scenario
		if (!loadingManager) loadingManager = new LoadingManager(this);
		for (const scenario of this.scenarios) {
			if (scenario.id === scenarioID || scenario.spawnAlways) {
				scenario.launch(loadingManager, this);
			}
		}
	}

	public restartScenario(): void
	{
		if (this.lastScenarioID !== undefined)
		{
			document.exitPointerLock();
			this.launchScenario(this.lastScenarioID);
		}
		else
		{
			console.warn('Can\'t restart scenario. Last scenarioID is undefined.');
		}
	}

	public clearEntities(): void
	{
		for (let i = 0; i < this.characters.length; i++) {
			this.remove(this.characters[i]);
			i--;
		}

		for (let i = 0; i < this.vehicles.length; i++) {
			this.remove(this.vehicles[i]);
			i--;
		}
	}


	public setDebugPhysics(enabled: boolean): void
	{
		this.params.Debug_Physics = enabled;

		if (enabled)
		{
			if (this.cannonDebugRenderer === undefined || this.cannonDebugRenderer === null)
			{
				this.cannonDebugRenderer = new CannonDebugRenderer(this.graphicsWorld, this.physicsWorld);
			}
		}
		else
		{
			if (this.cannonDebugRenderer !== undefined && this.cannonDebugRenderer !== null)
			{
				this.cannonDebugRenderer.clearMeshes();
				this.cannonDebugRenderer = undefined;
			}
		}

		this.characters.forEach((char) =>
		{
			char.raycastBox.visible = enabled;
		});
	}

	public setDebugFPS(enabled: boolean): void
	{
		this.params.Debug_FPS = enabled;
		UIManager.setFPSVisible(enabled);
	}

	public applyPlayerVehicleCollisions(enabled?: boolean): void
	{
		if (enabled !== undefined) this.params.Player_Vehicle_Collisions = enabled;
		const on = this.params.Player_Vehicle_Collisions !== false;
		for (const character of this.characters) character.applyPlayerCollisionFilter(on);
		for (const vehicle of this.vehicles) vehicle.applyPlayerCollisionFilter(on);
		if (this.networkManager !== undefined) this.networkManager.applyRemoteCollisionFilter(on);
	}

	public toggleMenu(): void
	{
		this.setMenuVisible(!this.menuVisible);
	}

	public setMenuVisible(visible: boolean): void
	{
		this.menuVisible = visible;

		// H hides menus only; frames / HUD / chat remain visible.
		const leftPanel = document.querySelector('.left-panel') as HTMLElement;
		if (leftPanel !== null) leftPanel.style.display = visible ? 'flex' : 'none';

		const gui = document.getElementById('dat-gui-container');
		if (gui !== null) gui.style.display = visible ? 'flex' : 'none';

		const consoleEl = document.getElementById('console');
		if (consoleEl !== null) consoleEl.style.display = visible ? 'flex' : 'none';
	}

	public updateControls(controls: any): void
	{
		// Controls UI removed. Keep the API so vehicles/characters can still call it.
		void controls;
	}

	private generateHTML(): void
	{
		// Fonts
		$('head').append('<link href="https://fonts.googleapis.com/css2?family=Alfa+Slab+One&display=swap" rel="stylesheet">');
		$('head').append('<link href="https://fonts.googleapis.com/css2?family=Solway:wght@400;500;700&display=swap" rel="stylesheet">');
		$('head').append('<link href="https://fonts.googleapis.com/css2?family=Cutive+Mono&display=swap" rel="stylesheet">');

		// Loader
		$(`	<div id="loading-screen">
				<div id="loading-screen-background"></div>
				<h1 id="main-title" class="sb-font">Sketchbook</h1>
				<div class="sb-spinner" aria-hidden="true"></div>
				<div id="loading-text">Loading...</div>
			</div>
		`).appendTo('body');

		// UI
		$(`	<div id="ui-container" style="display: none;">
				<div class="left-panel">
					<div id="console" class="panel-segment console-stack flex-bottom"></div>
				</div>
			</div>
		`).appendTo('body');

		// Canvas
		document.body.appendChild(this.renderer.domElement);
		this.renderer.domElement.id = 'canvas';
	}

	private createParamsGUI(scope: World): void
	{
		this.params = {
			Pointer_Lock: true,
			Mouse_Sensitivity: 0.3,
			Controller_Enabled: true,
			Controller_Deadzone: 0.15,
			Controller_Sensitivity: 1,
			Controller_Camera_Sensitivity: 6,
			Controller_Invert_Y: false,
			Time_Scale: 1,
			Shadows: true,
			Shadow_Map_Size: 2048,
			Shadow_Bias: 0.000001,
			Shadow_Normal_Bias: 0,
			Shadow_Radius: 1,
			Shadow_Distance: 250,
			Shadow_Light_Intensity: 2.5,
			Light_Leak_Fix: 0,
			Shadow_LOD: false,
			Shadow_LOD_Distance: 120,
			Object_LOD: false,
			Player_Vehicle_Collisions: true,
			Name_Tags: true,
			Object_Render_Distance: 300,
			Render_Scale: 1,
			Low_Power_Mode: false,
			Dynamic_Resolution: true,
			FXAA: true,
			VSync: true,
			Bloom: false,
			Bloom_Strength: 0.25,
			Day_Night_Cycle: false,
			Day_Night_Speed: 0.5,
			Debug_Physics: false,
			UI_Transparency: 0,
			Chat_Enabled: true,
			Chat_Proximity_Radius: 35,
			Voice_Enabled: false,
			Push_To_Talk: false,
			Voice_Mode: 0,
			Voice_Proximity_Radius: 35,
			Voice_Volume: 0.8,
			Debug_FPS: false,
			Sun_Elevation: 50,
			Sun_Rotation: 145,
		};

		const gui = new SketchbookGUI();
		this.gui = gui;

		// First run (nothing saved yet): start Chromebooks / weak GPUs in low-power mode
		if (!('Low_Power_Mode' in gui.savedSettings)) this.params.Low_Power_Mode = this.detectLowPowerDevice();

		// Scenario
		this.scenarioGUIFolder = gui.addFolder('Scenarios');
		this.scenarioGUIFolder.open();

		// Spawn
		let spawnFolder = gui.addFolder('Spawn');
		const spawnActions = {
			'Spawn car': () => { scope.carSpawner?.start('car'); },
			'Spawn truck': () => { scope.carSpawner?.start('truck'); },
			'Spawn van': () => { scope.carSpawner?.start('van'); },
			'Spawn coupe': () => { scope.carSpawner?.start('coupe'); },
			'Spawn hatchback': () => { scope.carSpawner?.start('hatchback'); },
			'Spawn offroad': () => { scope.carSpawner?.start('offroad'); }
		};
		spawnFolder.add(spawnActions, 'Spawn car');
		spawnFolder.add(spawnActions, 'Spawn truck');
		spawnFolder.add(spawnActions, 'Spawn van');
		spawnFolder.add(spawnActions, 'Spawn coupe');
		spawnFolder.add(spawnActions, 'Spawn hatchback');
		spawnFolder.add(spawnActions, 'Spawn offroad');
		spawnFolder.open();

		// World
		let worldFolder = gui.addFolder('World');
		worldFolder.add(this.params, 'Time_Scale', 0, 1).listen()
			.onChange((value) =>
			{
				scope.timeScaleTarget = value;
			});
		worldFolder.add(this.params, 'Sun_Elevation', 0, 180).listen()
			.onChange((value) =>
			{
				scope.sky.phi = value;
			});
		worldFolder.add(this.params, 'Sun_Rotation', 0, 360).listen()
			.onChange((value) =>
			{
				scope.sky.theta = value;
			});
		worldFolder.add(this.params, 'Day_Night_Cycle');
		worldFolder.add(this.params, 'Day_Night_Speed', 0, 4);
		worldFolder.add(this.params, 'Object_LOD');
		worldFolder.add(this.params, 'Shadow_LOD');
		worldFolder.add(this.params, 'Shadow_LOD_Distance', 20, 500);
		worldFolder.add(this.params, 'Player_Vehicle_Collisions')
			.onChange((value) => { scope.applyPlayerVehicleCollisions(value); });
		worldFolder.add(this.params, 'Object_Render_Distance', 50, 1000);

		// Settings — grouped by purpose
		const settingsFolder = gui.addFolder('Settings');

		const displayFolder = settingsFolder.addFolder('Display');
		displayFolder.addOptions(this.params, 'Light_Leak_Fix', [
			{ label: 'OFF', value: 0 },
			{ label: 'MEDIUM', value: 1 },
			{ label: 'HIGH', value: 2 }
		]).onChange((value) => { scope.setLightLeakFix(value); });
		displayFolder.add(this.params, 'Render_Scale', 0.5, 1).step(0.05).onChange((value) => { scope.setRenderScale(value); });
		displayFolder.add(this.params, 'Low_Power_Mode').onChange((value) => { scope.setLowPowerMode(value); scope.gui?.save(); });
		displayFolder.add(this.params, 'Dynamic_Resolution').onChange(() => { scope.updateDynamicResolution(0); scope.gui?.save(); });
		displayFolder.add(this.params, 'UI_Transparency', 0, 75).onChange(() => { scope.menuManager?.applyTransparency(); });
		displayFolder.add(this.params, 'FXAA');
		displayFolder.add(this.params, 'VSync');
		displayFolder.add(this.params, 'Bloom');
		displayFolder.add(this.params, 'Bloom_Strength', 0, 0.45).step(0.01);
		displayFolder.add(this.params, 'Shadows').onChange((enabled) => { scope.setShadowsEnabled(enabled); });
		const shadowFolder = displayFolder.addFolder('Shadows');
		shadowFolder.add(this.params, 'Shadow_Map_Size', 512, 12288).step(512).onChange((value) => { scope.setShadowMapSize(value); });
		shadowFolder.add(this.params, 'Shadow_Bias', -0.001, 0.001).step(0.00001).onChange((value) => { scope.setShadowBias(value); });
		shadowFolder.add(this.params, 'Shadow_Normal_Bias', 0, 0.1).step(0.001).onChange((value) => { scope.setShadowNormalBias(value); });
		shadowFolder.add(this.params, 'Shadow_Radius', 0, 8).onChange((value) => { scope.setShadowRadius(value); });
		shadowFolder.add(this.params, 'Shadow_Distance', 50, 600).onChange((value) => { scope.setShadowDistance(value); });
		shadowFolder.add(this.params, 'Shadow_Light_Intensity', 0, 5).onChange((value) => { scope.setShadowLightIntensity(value); });

		const controlsFolder = settingsFolder.addFolder('Controls');
		controlsFolder.add(this.params, 'Pointer_Lock').onChange((enabled) => { scope.inputManager.setPointerLock(enabled); });
		controlsFolder.add(this.params, 'Mouse_Sensitivity', 0, 1)
			.onChange((value) => { scope.cameraOperator.setSensitivity(value, value * 0.8); });
		controlsFolder.add(this.params, 'Controller_Enabled');
		controlsFolder.add(this.params, 'Controller_Deadzone', 0, .45).step(.01);
		controlsFolder.add(this.params, 'Controller_Sensitivity', .1, 3).step(.05);
		controlsFolder.add(this.params, 'Controller_Camera_Sensitivity', .1, 8).step(.1);
		controlsFolder.add(this.params, 'Controller_Invert_Y');

		const chatFolder = settingsFolder.addFolder('Chat');
		chatFolder.add(this.params, 'Chat_Enabled').onChange(() => { scope.menuManager?.applyChatVisibility(); });
		chatFolder.add(this.params, 'Chat_Proximity_Radius', 5, 150);

		const voiceFolder = settingsFolder.addFolder('Voice');
		voiceFolder.add(this.params, 'Voice_Enabled').onChange((enabled) => {
			if (!enabled) scope.networkManager?.voice.stop();
			else if (scope.networkManager?.inMultiplayer) scope.networkManager.voice.start();
		});
		voiceFolder.add(this.params, 'Push_To_Talk').onChange((enabled) => { scope.networkManager?.voice.setPushToTalk(enabled); });
		voiceFolder.add(this.params, 'Voice_Mode', 0, 1).step(1)
			.onChange((value) => { scope.networkManager?.voice.setMode(value === 0 ? 'proximity' : 'full'); });
		voiceFolder.add(this.params, 'Voice_Proximity_Radius', 5, 150);
		voiceFolder.add(this.params, 'Voice_Volume', 0, 1);

		const debugFolder = settingsFolder.addFolder('Debug');
		debugFolder.add(this.params, 'Debug_Physics').onChange((enabled) => { scope.setDebugPhysics(enabled); });
		debugFolder.add(this.params, 'Debug_FPS').onChange((enabled) => { scope.setDebugFPS(enabled); });

		settingsFolder.open();
		displayFolder.open();

		gui.open();

		// ?quality=low / ?quality=high in the URL forces low-power mode on / off
		const quality = /[?&]quality=(low|high)/i.exec(window.location.search);
		if (quality !== null) this.params.Low_Power_Mode = quality[1].toLowerCase() === 'low';
	}

	// ------------------------------------------------------------------
	// Restore persisted settings side effects
	// ------------------------------------------------------------------

	public applyRestoredSettings(): void
	{
		if (this.params === undefined) return;

		// Sun
		if (this.sky !== undefined)
		{
			this.sky.phi = this.params.Sun_Elevation;
			this.sky.theta = this.params.Sun_Rotation;
		}

		// Input
		if (this.inputManager !== undefined) this.inputManager.setPointerLock(this.params.Pointer_Lock);
		if (this.cameraOperator !== undefined)
		{
			this.cameraOperator.setSensitivity(this.params.Mouse_Sensitivity, this.params.Mouse_Sensitivity * 0.8);
		}

		// Time
		this.setTimeScale(this.params.Time_Scale);

		// Render resolution + low-power state
		this.setRenderScale(this.params.Render_Scale);
		this.setLowPowerMode(this.params.Low_Power_Mode === true);

		// Diagnostics
		UIManager.setFPSVisible(this.params.Debug_FPS === true);
		if (this.params.Debug_Physics === true)
		{
			if (this.cannonDebugRenderer === undefined || this.cannonDebugRenderer === null)
			{
				this.cannonDebugRenderer = new CannonDebugRenderer(this.graphicsWorld, this.physicsWorld);
			}
			this.characters.forEach((char) => { char.raycastBox.visible = true; });
		}
	}

	// ------------------------------------------------------------------
	// Shadow settings
	// ------------------------------------------------------------------

	public setShadowsEnabled(enabled: boolean): void
	{
		this.params.Shadows = enabled;
		if (this.sky === undefined || this.sky.csm === undefined) return;
		this.sky.csm.lights.forEach((light) => { light.castShadow = enabled; });
	}

	public setShadowMapSize(size: number): void
	{
		const requested = Math.round(Number(size) || 2048);
		const maxSupported = Math.min(12288, this.renderer?.capabilities?.maxTextureSize || 12288);
		const clamped = THREE.MathUtils.clamp(requested, 256, maxSupported);
		this.params.Shadow_Map_Size = clamped;

		if (clamped < requested && typeof window !== 'undefined' && window.console !== undefined)
		{
			window.console.warn('Shadow map size ' + requested + ' exceeds this GPU limit; using ' + clamped + '.');
		}

		if (this.sky === undefined || this.sky.csm === undefined) return;

		this.sky.csm.shadowMapSize = clamped;
		this.sky.csm.lights.forEach((light) => {
			light.shadow.mapSize.width = clamped;
			light.shadow.mapSize.height = clamped;

			const shadowAny = light.shadow as any;
			if (shadowAny.map !== undefined && shadowAny.map !== null)
			{
				shadowAny.map.dispose();
				shadowAny.map = null;
			}
		});
		if (this.renderer !== undefined && this.renderer.shadowMap !== undefined) (this.renderer.shadowMap as any).needsUpdate = true;
	}

	private getLightLeakLevel(): number
	{
		return THREE.MathUtils.clamp(Math.round(Number(this.params?.Light_Leak_Fix) || 0), 0, 2);
	}

	private effectiveShadowBias(): number
	{
		const base = Number(this.params?.Shadow_Bias) || 0;
		const level = this.getLightLeakLevel();
		if (level === 0) return base;
		// Never go negative: negative bias can reintroduce shadow acne.
		if (level === 1) return THREE.MathUtils.clamp(base, 0, 0.00002);
		return THREE.MathUtils.clamp(base, 0, 0.00005);
	}

	private effectiveShadowNormalBias(): number
	{
		const base = Math.max(0, Number(this.params?.Shadow_Normal_Bias) || 0);
		const level = this.getLightLeakLevel();
		if (level === 0) return base;
		// Large normal bias detaches shadows and lets light bleed at contact points.
		if (level === 1) return Math.min(base, 0.002);
		return 0;
	}

	private effectiveShadowRadius(): number
	{
		const base = Math.max(0, Number(this.params?.Shadow_Radius) || 0);
		const level = this.getLightLeakLevel();
		if (level === 0) return base;
		if (level === 1) return Math.min(base, 1);
		return Math.min(base, 0.5);
	}

	public setLightLeakFix(value: any): void
	{
		this.params.Light_Leak_Fix = THREE.MathUtils.clamp(Math.round(Number(value) || 0), 0, 2);
		this.applyLightLeakFix();
	}

	private applyLightLeakFix(): void
	{
		if (this.sky === undefined || this.sky.csm === undefined) return;

		const csm = this.sky.csm;
		const level = this.getLightLeakLevel();
		// Leave the CSM frustum alone; shrinking lightMargin clipped shadows and
		// made leakage more visible in practice.
		csm.lightMargin = 200;

		const bias = this.effectiveShadowBias();
		const normalBias = this.effectiveShadowNormalBias();
		const radius = this.effectiveShadowRadius();
		csm.shadowBias = bias;
		csm.lights.forEach((light) => {
			light.shadow.bias = bias;
			light.shadow.normalBias = normalBias;
			light.shadow.radius = radius;
		});
	}

	public setShadowBias(value: number): void
	{
		this.params.Shadow_Bias = value;
		this.applyLightLeakFix();
	}

	public setShadowNormalBias(value: number): void
	{
		this.params.Shadow_Normal_Bias = value;
		this.applyLightLeakFix();
	}

	public setShadowRadius(value: number): void
	{
		this.params.Shadow_Radius = value;
		this.applyLightLeakFix();
	}

	public setShadowDistance(value: number): void
	{
		const clamped = THREE.MathUtils.clamp(value || 250, 1, 5000);
		this.params.Shadow_Distance = clamped;
		if (this.sky === undefined || this.sky.csm === undefined) return;

		const csm = this.sky.csm;
		csm.far = clamped;

		// Rebuild the source frustum for the new shadow distance
		const mainFrustum = (csm as any).mainFrustum;
		if (mainFrustum !== undefined)
		{
			mainFrustum.far = clamped;
			mainFrustum.vertices = { near: [], far: [] };
			mainFrustum.getViewSpaceVertices();
		}

		csm.getBreaks();
		csm.initCascades();
		if (typeof csm.updateUniforms === 'function') csm.updateUniforms();
	}

	public setShadowLightIntensity(value: number): void
	{
		this.params.Shadow_Light_Intensity = value;
		if (this.sky === undefined || this.sky.csm === undefined) return;

		this.sky.csm.lightIntensity = value;
		this.sky.csm.lights.forEach((light) => { light.intensity = value; });
	}

	public getRenderPixelRatio(): number
	{
		let dpr = Number(window.devicePixelRatio) || 1;
		// HiDPI laptop / Chromebook screens (1.25-2x) cost 1.5-4x the pixels: cap them in low-power mode
		if (this.params?.Low_Power_Mode === true) dpr = Math.min(dpr, 1);
		const scale = THREE.MathUtils.clamp(Number(this.params?.Render_Scale) || 1, 0.5, 1);
		return Math.max(0.25, dpr * scale * this.dynamicResolutionScale);
	}

	public setRenderScale(value: number): void
	{
		if (this.params === undefined) return;

		const scale = THREE.MathUtils.clamp(Number(value) || 1, 0.5, 1);
		this.params.Render_Scale = scale;

		const renderPixelRatio = this.getRenderPixelRatio();
		const width = window.innerWidth;
		const height = window.innerHeight;
		this.renderer.setPixelRatio(renderPixelRatio);
		this.renderer.setSize(width, height);
		if (this.composer !== undefined)
		{
			// EffectComposer multiplies by its own pixel ratio: pass CSS pixels, not device pixels
			this.composer.setPixelRatio(renderPixelRatio);
			this.composer.setSize(width, height);
		}
		if (this.fxaaPass !== undefined) this.fxaaPass.material['uniforms'].resolution.value.set(
			1 / (width * renderPixelRatio),
			1 / (height * renderPixelRatio)
		);
	}

	public setLowPowerMode(enabled: boolean): void
	{
		if (this.params === undefined) return;

		this.params.Low_Power_Mode = enabled;

		if (enabled)
		{
			// The GUI saves the reduced values, so keep what to restore across reloads too
			if (this.lowPowerSnapshot === null) this.lowPowerSnapshot = World.readLowPowerSnapshot();
			if (this.lowPowerSnapshot === null)
			{
				this.lowPowerSnapshot = {
					FXAA: this.params.FXAA,
					Bloom: this.params.Bloom,
					Object_LOD: this.params.Object_LOD,
					Shadow_LOD: this.params.Shadow_LOD,
					Object_Render_Distance: this.params.Object_Render_Distance,
					Shadow_LOD_Distance: this.params.Shadow_LOD_Distance,
					Render_Scale: this.params.Render_Scale,
					Shadow_Map_Size: this.params.Shadow_Map_Size,
					solverIterations: this.physicsWorld.solver.iterations,
					physicsMaxPrediction: this.physicsMaxPrediction,
				};
				try { window.localStorage.setItem(World.lowPowerSnapshotKey, JSON.stringify(this.lowPowerSnapshot)); }
				catch (e) { /* storage unavailable */ }
			}

			this.params.FXAA = false;
			this.params.Bloom = false;
			this.params.Object_LOD = true;
			this.params.Shadow_LOD = true;
			this.params.Object_Render_Distance = 150;
			this.params.Shadow_LOD_Distance = 80;
			this.setRenderScale(Math.min(Number(this.lowPowerSnapshot.Render_Scale) || 1, 0.75));
			this.setShadowMapSize(Math.min(Number(this.lowPowerSnapshot.Shadow_Map_Size) || 2048, 1024));
			this.physicsWorld.solver.iterations = 10;
			this.physicsMaxPrediction = 120;
		}
		else
		{
			if (this.lowPowerSnapshot === null) this.lowPowerSnapshot = World.readLowPowerSnapshot();
			if (this.lowPowerSnapshot === null) return;

			const snapshot = this.lowPowerSnapshot;
			this.params.FXAA = snapshot.FXAA;
			this.params.Bloom = snapshot.Bloom;
			this.params.Object_LOD = snapshot.Object_LOD;
			this.params.Shadow_LOD = snapshot.Shadow_LOD;
			this.params.Object_Render_Distance = snapshot.Object_Render_Distance;
			this.params.Shadow_LOD_Distance = snapshot.Shadow_LOD_Distance;
			this.setRenderScale(snapshot.Render_Scale);
			this.setShadowMapSize(snapshot.Shadow_Map_Size);
			this.physicsWorld.solver.iterations = snapshot.solverIterations;
			this.physicsMaxPrediction = snapshot.physicsMaxPrediction;
			this.lowPowerSnapshot = null;
			try { window.localStorage.removeItem(World.lowPowerSnapshotKey); }
			catch (e) { /* storage unavailable */ }
		}
	}

	private static readonly lowPowerSnapshotKey: string = 'sketchbook.lowpower.snapshot';

	private static readLowPowerSnapshot(): any
	{
		try
		{
			const snapshot = JSON.parse(window.localStorage.getItem(World.lowPowerSnapshotKey));
			return (snapshot !== null && typeof snapshot === 'object') ? snapshot : null;
		}
		catch (e) { return null; }
	}

	/**
	 * Dynamic resolution: lowers the render resolution (on top of Render_Scale) while the
	 * frame rate stays under ~45 fps and raises it again once there is headroom. A drop that
	 * does not raise the frame rate (CPU-bound, or the browser caps fps on battery) is undone.
	 */
	public updateDynamicResolution(frameSeconds: number): void
	{
		if (this.params === undefined) return;

		if (this.params.Dynamic_Resolution !== true)
		{
			if (this.dynamicResolutionScale !== 1)
			{
				this.dynamicResolutionScale = 1;
				this.setRenderScale(this.params.Render_Scale);
			}
			return;
		}
		if (!(frameSeconds > 0) || document.hidden) return;

		this.dynamicResolutionFrames++;
		this.dynamicResolutionElapsed += frameSeconds;
		if (this.dynamicResolutionElapsed < 1) return;

		const fps = this.dynamicResolutionFrames / this.dynamicResolutionElapsed;
		this.dynamicResolutionFrames = 0;
		this.dynamicResolutionElapsed = 0;
		if (this.dynamicResolutionCooldown > 0) this.dynamicResolutionCooldown--;

		let scale = this.dynamicResolutionScale;
		const check = this.dynamicResolutionCheck;
		this.dynamicResolutionCheck = null;

		if (check !== null && fps < check.fps * 1.08)
		{
			// the last drop did not help: not GPU-bound, go back and leave it alone for a while
			scale = check.scale;
			this.dynamicResolutionCooldown = 20;
			this.dynamicResolutionGoodSeconds = 0;
		}
		else if (fps < 45 && scale > 0.6 && this.dynamicResolutionCooldown === 0)
		{
			this.dynamicResolutionCheck = { scale: scale, fps: fps };
			scale = Math.max(0.6, Math.round((scale - 0.1) * 100) / 100);
			this.dynamicResolutionGoodSeconds = 0;
		}
		else if (fps > 57)
		{
			this.dynamicResolutionGoodSeconds++;
			if (this.dynamicResolutionGoodSeconds >= 3 && scale < 1)
			{
				scale = Math.min(1, Math.round((scale + 0.05) * 100) / 100);
				this.dynamicResolutionGoodSeconds = 0;
			}
		}
		else
		{
			this.dynamicResolutionGoodSeconds = 0;
		}

		if (scale !== this.dynamicResolutionScale)
		{
			this.dynamicResolutionScale = scale;
			this.setRenderScale(this.params.Render_Scale);
		}
	}

	/**
	 * First-run guess: Chromebooks, software / mobile GPUs and very small machines.
	 */
	private detectLowPowerDevice(): boolean
	{
		const ua = navigator.userAgent || '';
		const cores = navigator.hardwareConcurrency || 4;
		const memory = (navigator as any).deviceMemory || 8;
		let gpu = '';
		try
		{
			const gl = this.renderer.getContext();
			const info = gl.getExtension('WEBGL_debug_renderer_info');
			if (info) gpu = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
		}
		catch (e) { /* no renderer info */ }

		return /CrOS/.test(ua) ||
			/SwiftShader|llvmpipe|Software|Mali|Adreno|PowerVR|Microsoft Basic Render/i.test(gpu) ||
			cores <= 2 || memory <= 2;
	}

	public applyShadowSettings(): void
	{
		this.setShadowsEnabled(this.params.Shadows);
		this.setShadowMapSize(this.params.Shadow_Map_Size);
		this.setShadowBias(this.params.Shadow_Bias);
		this.setShadowNormalBias(this.params.Shadow_Normal_Bias);
		this.setShadowRadius(this.params.Shadow_Radius);
		this.setShadowDistance(this.params.Shadow_Distance);
		this.setShadowLightIntensity(this.params.Shadow_Light_Intensity);
		this.setLightLeakFix(this.params.Light_Leak_Fix);
	}
}