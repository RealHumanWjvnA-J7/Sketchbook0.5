import * as THREE from 'three';
import * as CANNON from 'cannon';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';

import { World } from '../world/World';
import { Car } from '../vehicles/Car';
import { Truck } from '../vehicles/Truck';
import { Van } from '../vehicles/Van';
import { Coupe } from '../vehicles/Coupe';
import { Hatchback } from '../vehicles/Hatchback';
import { Offroad } from '../vehicles/Offroad';
import { CollisionGroups } from '../enums/CollisionGroups';
import * as Utils from '../core/FunctionLibrary';
import { IUpdatable } from '../interfaces/IUpdatable';

export type SpawnVehicleType = 'car' | 'truck' | 'van' | 'coupe' | 'hatchback' | 'offroad';

function vehicleLabel(type: SpawnVehicleType): string
{
	if (type === 'offroad') return 'Off-road';
	return type.charAt(0).toUpperCase() + type.slice(1);
}

function createVehicle(type: SpawnVehicleType, gltf: any): Car
{
	switch (type)
	{
		case 'truck': return new Truck(gltf);
		case 'van': return new Van(gltf);
		case 'coupe': return new Coupe(gltf);
		case 'hatchback': return new Hatchback(gltf);
		case 'offroad': return new Offroad(gltf);
		default: return new Car(gltf);
	}
}

/**
 * Car + truck + van spawner.
 *
 * Press B (or the GUI button). An outline shows where a vehicle would spawn;
 * mouse aims; click on the canvas to place. Pointer lock is released.
 * Escape cancels.
 */
export class CarSpawner implements IUpdatable
{
	public updateOrder: number = 4.3;

	public world: World;
	public active: boolean = false;
	public vehicleType: SpawnVehicleType = 'car';

	private loader: GLTFLoader;
	private outline: THREE.LineSegments;
	private hintElement: HTMLElement = null;
	private canvas: HTMLElement;
	private mouseNDC: THREE.Vector2 = new THREE.Vector2(0, 0);
	private rayLength: number = 150;
	private lastGoodTarget: THREE.Vector3 = null;
	private placementBlocked: boolean = false;
	private lastBlockedHint: boolean = null;

	constructor(world: World)
	{
		this.world = world;
		this.loader = new GLTFLoader();
		this.canvas = world.renderer.domElement;

		// Outline (box car silhouette; not added to physics)
		const box = new THREE.BoxGeometry(1.9, 1.2, 4.3);
		const edges = new THREE.EdgesGeometry(box);
		const material = new THREE.LineBasicMaterial({
			color: 0xffffff,
			transparent: true,
			opacity: 0.9,
			depthTest: false,
		});
		this.outline = new THREE.LineSegments(edges, material);
		this.outline.name = 'CarSpawnerOutline';
		this.outline.position.y = 0.6;
		this.outline.renderOrder = 1001;
		this.outline.visible = false;
		this.outline.frustumCulled = false;
		this.outline.userData.noLOD = true;
		// `EdgesGeometry` has no shadows; rendering LOD shouldn't touch it (not a Mesh anyway)
		this.world.graphicsWorld.add(this.outline);
		box.dispose();

		// Hint
		this.hintElement = document.createElement('div');
		this.hintElement.id = 'car-spawner-hint';
		this.hintElement.className = 'car-spawner-hint';
		this.hintElement.style.display = 'none';
		document.body.appendChild(this.hintElement);

		// Input
		document.addEventListener('mousemove', (event: MouseEvent) => { this.onMouseMove(event); }, false);
		document.addEventListener('keydown', (event: KeyboardEvent) =>
		{
			if (event.repeat) return;
			if (this.world.inputManager !== undefined && this.world.inputManager.isUiInputBlocked(event)) return;
			if (event.code === 'KeyB')
			{
				event.preventDefault();
				this.toggle();
			}
			else if (event.code === 'Escape' && this.active)
			{
				event.preventDefault();
				this.cancel();
			}
		}, false);

		this.canvas.addEventListener('mousedown', (event: MouseEvent) =>
		{
			if (!this.active || event.button !== 0) return;
			event.preventDefault();
			event.stopPropagation();
			event.stopImmediatePropagation();
			this.place();
		}, true);
	}

	public update(timeStep: number): void
	{
		if (!this.active) return;
		this.updateOutline();
	}

	public toggle(): void
	{
		if (this.active) this.cancel(); else this.start(this.vehicleType);
	}

	private getFootprint(vehicleType: SpawnVehicleType): [number, number, number]
	{
		const footprints: { [key: string]: [number, number, number] } = {
			truck: [1.32, 1.1, 3.42],
			van: [1.32, 1.23, 3.12],
			coupe: [1.28, 0.98, 2.97],
			hatchback: [1.24, 1.08, 2.68],
			offroad: [1.42, 0.98, 2.76]
		};
		return footprints[vehicleType] || [1.9, 1.2, 4.3];
	}

	public start(vehicleType: SpawnVehicleType = 'car'): void
	{
		if (this.active) return;
		this.vehicleType = vehicleType;
		this.active = true;
		this.outline.visible = true;
		this.mouseNDC.set(0, 0);	// start centred; stale pointer-lock mouse can fling the aim
		this.lastGoodTarget = null;
		this.placementBlocked = false;
		this.lastBlockedHint = null;

		// Keep the existing car silhouette; show each vehicle's footprint.
		const footprint = this.getFootprint(vehicleType);
		this.outline.scale.set(footprint[0] / 1.9, footprint[1] / 1.2, footprint[2] / 4.3);

		if (this.hintElement !== null)
		{
			this.hintElement.style.display = 'flex';
			this.hintElement.innerHTML = this.hintHTML(false);
		}

		// Unlock the mouse
		document.exitPointerLock();

		this.updateOutline();
	}

	public cancel(): void
	{
		this.active = false;
		this.outline.visible = false;
		if (this.hintElement !== null) this.hintElement.style.display = 'none';
		document.exitPointerLock();
	}

	public place(): void
	{
		if (!this.active) return;
		this.updateOutline();
		if (this.placementBlocked)
		{
			this.setHint(true);
			return;	// keep aiming; don't spawn inside geometry/another vehicle
		}

		const network = this.world.networkManager;
		const multiplayer = network !== undefined && network.inMultiplayer && network.isSignedIn();
		const localCount = multiplayer ? this.world.vehicles.filter((v) => v.userData !== undefined && v.userData.spawnedBy === network.uid).length : 0;

		const deny = () => {
			if (multiplayer) network.notice('Vehicle limit reached: 3 per player in multiplayer.');
			this.cancel();
		};

		const spawnNow = () => {
			this.finishPlacement(multiplayer ? network.uid : 'guest');
		};

		if (!multiplayer)
		{
			spawnNow();
			return;
		}

		const db = network.getDatabase();
		if (db === null || db === undefined)
		{
			if (localCount >= 3) deny(); else spawnNow();
			return;
		}

		db.ref('lobbies/' + network.lobby + '/spawns/' + network.uid + '/count').once('value').then((snap) => {
			const remoteCount = snap.exists() ? Number(snap.val()) || 0 : 0;
			if (Math.max(localCount, remoteCount) >= 3) deny(); else spawnNow();
		}).catch(() => {
			if (localCount >= 3) deny(); else spawnNow();
		});
		return;
	}

	private finishPlacement(spawnedBy: string): void
	{
		this.updateOutline();

		const spawnPosition = this.outline.position.clone();
		spawnPosition.y -= 0.05;			// outline sits slightly above target
		spawnPosition.y += 1.0;			// car chassis spawn height

		const spawnRotation = this.outline.rotation.y;
		const spawnQuaternion = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spawnRotation);
		const cannonSpawnQuaternion = Utils.cannonQuat(spawnQuaternion);

		const spawnPoint = new THREE.Object3D();
		spawnPoint.position.copy(spawnPosition);
		spawnPoint.quaternion.copy(spawnQuaternion);
		spawnPoint.rotation.y = spawnRotation;

		const vehicleType = this.vehicleType;
		this.cancel();

		this.loader.load('build/assets/' + vehicleType + '.glb', (gltf: any) =>
		{
			const vehicle = createVehicle(vehicleType, gltf);
			vehicle.spawnPoint = spawnPoint;
			vehicle.userData.spawnedBy = spawnedBy;

			vehicle.setPosition(spawnPosition.x, spawnPosition.y, spawnPosition.z);

			vehicle.collision.quaternion.copy(cannonSpawnQuaternion);
			(vehicle.collision as any).previousQuaternion.copy(cannonSpawnQuaternion);
			vehicle.collision.interpolatedQuaternion.copy(cannonSpawnQuaternion);
			(vehicle.collision as any).initQuaternion.copy(cannonSpawnQuaternion);

			vehicle.collision.velocity.setZero();
			vehicle.collision.angularVelocity.setZero();

			// Sync interpolated position
			const cannonPos = Utils.cannonVector(spawnPosition);
			vehicle.collision.position.copy(cannonPos);
			(vehicle.collision as any).previousPosition.copy(cannonPos);
			vehicle.collision.interpolatedPosition.copy(cannonPos);

			vehicle.collision.wakeUp();
			this.world.add(vehicle);

			this.world.console?.addMessage(vehicleLabel(vehicleType) + ' placed. Walk up and press F to drive it.');
		}, undefined, (error) =>
		{
			console.error('CarSpawner: failed to load vehicle model', error);
			this.world.console?.addMessage('That vehicle didn\'t load. Try again.');
		});
	}

	private onMouseMove(event: MouseEvent): void
	{
		const rect = this.canvas.getBoundingClientRect();
		if (rect.width === 0 || rect.height === 0) return;

		this.mouseNDC.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
		this.mouseNDC.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
	}

	private setHint(blocked: boolean): void
	{
		if (this.hintElement === null || this.lastBlockedHint === blocked) return;
		this.lastBlockedHint = blocked;
		this.hintElement.innerHTML = this.hintHTML(blocked);
	}

	/** "Truck  Aim with the mouse  [Click] Place  [Esc] Cancel" (only fixed strings, no user text). */
	private hintHTML(blocked: boolean): string
	{
		return '<strong>' + vehicleLabel(this.vehicleType) + '</strong>' +
			'<span' + (blocked ? ' class="blocked">No room here, aim somewhere else' : '>Aim with the mouse') + '</span>' +
			'<span><kbd>Click</kbd> Place</span><span><kbd>Esc</kbd> Cancel</span>';
	}

	private snapToGround(point: THREE.Vector3): THREE.Vector3 | null
	{
		const physicsWorld = this.world.physicsWorld;
		if (physicsWorld === undefined || physicsWorld === null) return point.clone();
		const start = Utils.cannonVector(point.clone().add(new THREE.Vector3(0, 4, 0)));
		const end = Utils.cannonVector(point.clone().add(new THREE.Vector3(0, -6, 0)));
		const result = new CANNON.RaycastResult();
		let hit = false;
		try
		{
			hit = physicsWorld.raycastClosest(start, end, {
				collisionFilterMask: CollisionGroups.Default,
				skipBackfaces: false,
			}, result);
		}
		catch (e) { return point.clone(); }
		if (!hit) return point.clone();
		if (result.hitNormalWorld.y < .35) return null;	// wall / steep face: not a spawn surface
		const ground = Utils.threeVector(result.hitPointWorld);
		return isFinite(ground.x) && isFinite(ground.y) && isFinite(ground.z) ? ground : null;
	}

	private isBlockedByVehicle(point: THREE.Vector3): boolean
	{
		const footprint = this.getFootprint(this.vehicleType);
		const halfWidth = footprint[0] / 2; const halfLength = footprint[2] / 2;
		const yaw = this.outline.rotation.y;
		const cosYaw = Math.cos(yaw); const sinYaw = Math.sin(yaw);
		for (const vehicle of this.world.vehicles)
		{
			if (vehicle === null || vehicle === undefined || vehicle.position === undefined) continue;
			const otherType = (vehicle.userData?.vehicleModel || 'car') as SpawnVehicleType;
			const otherFootprint = this.getFootprint(otherType);
			const dx = point.x - vehicle.position.x; const dz = point.z - vehicle.position.z;
			const dy = Math.abs(point.y - vehicle.position.y);
			if (dy >= 3) continue;
			// Oriented-box overlap in the candidate frame (side-by-side stays allowed).
			const localX = dx * cosYaw - dz * sinYaw;
			const localZ = dx * sinYaw + dz * cosYaw;
			if (Math.abs(localX) < halfWidth + otherFootprint[0] / 2 + .3 &&
				Math.abs(localZ) < halfLength + otherFootprint[2] / 2 + .3) return true;
		}

		// Remote multiplayer vehicles occupy space too.
		const remoteVehicles = (this.world.networkManager as any)?.remoteVehicles;
		if (remoteVehicles !== undefined && remoteVehicles !== null)
		{
			for (const key in remoteVehicles)
			{
				if (!remoteVehicles.hasOwnProperty(key)) continue;
				const remote = remoteVehicles[key];
				if (remote === null || remote === undefined || remote.position === undefined) continue;
				const dx = point.x - remote.position.x; const dz = point.z - remote.position.z;
				const dy = Math.abs(point.y - remote.position.y);
				if (dy >= 3) continue;
				const localX = dx * cosYaw - dz * sinYaw;
				const localZ = dx * sinYaw + dz * cosYaw;
				const otherFootprint: [number, number, number] = [1.9, 1.2, 4.3];
				if (Math.abs(localX) < halfWidth + otherFootprint[0] / 2 + .3 &&
					Math.abs(localZ) < halfLength + otherFootprint[2] / 2 + .3) return true;
			}
		}
		return false;
	}

	private updateOutline(): void
	{
		let target = this.getAimTarget();
		const snapped = this.snapToGround(target);
		this.placementBlocked = snapped === null || this.isBlockedByVehicle(snapped || target);
		if (snapped !== null) target = snapped;
		if (target.y < 14.989) target = target.clone().setY(14.989);

		const forward = this.getHorizontalCameraForward();
		this.outline.visible = true;
		this.outline.position.copy(target);
		this.outline.position.y += 0.05;
		this.outline.rotation.set(0, Math.atan2(forward.x, forward.z), 0);
		this.outline.updateMatrixWorld(true);

		const material = this.outline.material as THREE.LineBasicMaterial;
		if (material !== undefined && material !== null && material.color !== undefined)
		{
			material.color.setHex(this.placementBlocked ? 0x555555 : 0xffffff);
		}
		this.setHint(this.placementBlocked);
	}

	private getAimDirection(): THREE.Vector3
	{
		const direction = new THREE.Vector3(this.mouseNDC.x, this.mouseNDC.y, 0.5);
		direction.unproject(this.world.camera);
		direction.sub(this.world.camera.position).normalize();
		return direction;
	}

	private getHorizontalCameraForward(): THREE.Vector3
	{
		const forward = new THREE.Vector3();
		this.world.camera.getWorldDirection(forward);
		forward.y = 0;
		if (forward.lengthSq() < 1e-5) forward.set(0, 0, 1); else forward.normalize();
		return forward;
	}

	private getAimTarget(): THREE.Vector3
	{
		const camera = this.world.camera;
		const direction = this.getAimDirection();
		const origin = camera.position.clone();

		const start = Utils.cannonVector(origin);
		const end = Utils.cannonVector(origin.clone().add(direction.clone().multiplyScalar(this.rayLength)));
		const result = new CANNON.RaycastResult();
		const options = {
			collisionFilterMask: CollisionGroups.Default,
			skipBackfaces: true,
		};

		let hit = false;
		try
		{
			hit = this.world.physicsWorld.raycastClosest(start, end, options, result);
		}
		catch (e) { hit = false; }

		if (hit && result.hitNormalWorld.y >= .35)
		{
			const hitPoint = Utils.threeVector(result.hitPointWorld);
			if (isFinite(hitPoint.x) && isFinite(hitPoint.y) && isFinite(hitPoint.z))
			{
				this.lastGoodTarget = hitPoint.clone();
				if (hitPoint.y < 14.989) hitPoint.y = 14.989;	// never park the outline under terrain/water
				return hitPoint;
			}
		}

		// No hit: reuse the last valid ground point if we have one. Otherwise project
		// to sea level (not y=0, which is ~15 m under the terrain and invisible).
		if (this.lastGoodTarget !== null)
		{
			const fallback = this.lastGoodTarget.clone();
			if (fallback.y < 14.989) fallback.y = 14.989;
			return fallback;
		}

		let target = origin.clone().add(direction.clone().multiplyScalar(8));
		if (direction.y < -0.01)
		{
			const t = (14.989 - origin.y) / direction.y;
			if (t > 0 && t < this.rayLength) target = origin.clone().add(direction.clone().multiplyScalar(t));
		}

		if (!isFinite(target.x) || !isFinite(target.z)) target.set(origin.x, 14.989, origin.z);
		if (target.y < 14.989) target.y = 14.989;
		return target;
	}
}
