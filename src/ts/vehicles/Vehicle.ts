import { Character } from '../characters/Character';
import * as THREE from 'three';
import * as CANNON from 'cannon';
import { World } from '../world/World';
import _ = require('lodash');
import { KeyBinding } from '../core/KeyBinding';
import { VehicleSeat } from './VehicleSeat';
import { Wheel } from './Wheel';
import { VehicleDoor } from './VehicleDoor';
import * as Utils from '../core/FunctionLibrary';
import { CollisionGroups } from '../enums/CollisionGroups';
import { SwitchingSeats } from '../characters/character_states/vehicles/SwitchingSeats';
import { EntityType } from '../enums/EntityType';
import { IWorldEntity } from '../interfaces/IWorldEntity';

export abstract class Vehicle extends THREE.Object3D implements IWorldEntity
{
	public updateOrder: number = 2;
	public abstract entityType: EntityType;
	
	public controllingCharacter: Character;
	public actions: { [action: string]: KeyBinding; } = {};
	public rayCastVehicle: CANNON.RaycastVehicle;
	public seats: VehicleSeat[] = [];
	public wheels: Wheel[] = [];
	public drive: string;
	public camera: any;
	public world: World;
	public help: THREE.AxesHelper;
	public collision: CANNON.Body;
	public materials: THREE.Material[] = [];
	public spawnPoint: THREE.Object3D;
	private modelContainer: THREE.Group;

	private firstPerson: boolean = false;
	private detailedCarHull: boolean = false;

	public get isFirstPerson(): boolean
	{
		return this.firstPerson;
	}

	constructor(gltf: any, handlingSetup?: any)
	{
		super();

		if (handlingSetup === undefined) handlingSetup = {};
		this.detailedCarHull = handlingSetup.carHull === true;
		handlingSetup.chassisConnectionPointLocal = new CANNON.Vec3(),
		handlingSetup.axleLocal = new CANNON.Vec3(-1, 0, 0);
		handlingSetup.directionLocal = new CANNON.Vec3(0, -1, 0);

		// Physics mat
		let mat = new CANNON.Material('Mat');
		mat.friction = 0.01;

		// Collision body
		this.collision = new CANNON.Body({ mass: 50 });
		this.collision.material = mat;

		// Read GLTF
		this.readVehicleData(gltf);

		this.modelContainer = new THREE.Group();
		this.add(this.modelContainer);
		this.modelContainer.add(gltf.scene);
		// this.setModel(gltf.scene);

		// Raycast vehicle component
		this.rayCastVehicle = new CANNON.RaycastVehicle({
			chassisBody: this.collision,
			indexUpAxis: 1,
			indexRightAxis: 0,
			indexForwardAxis: 2
		});

		const defaultWheelRadius = handlingSetup.radius;
		this.wheels.forEach((wheel) =>
		{
			handlingSetup.chassisConnectionPointLocal.set(wheel.position.x, wheel.position.y + 0.2, wheel.position.z);
			if (isFinite(wheel.radius) && wheel.radius > 0) handlingSetup.radius = wheel.radius;
			else if (defaultWheelRadius !== undefined) handlingSetup.radius = defaultWheelRadius;
			const index = this.rayCastVehicle.addWheel(handlingSetup);
			wheel.rayCastWheelInfoIndex = index;
		});
		if (defaultWheelRadius !== undefined) handlingSetup.radius = defaultWheelRadius;

		this.help = new THREE.AxesHelper(2);
	}

	public noDirectionPressed(): boolean
	{
		return true;
	}

	public update(timeStep: number): void
	{
		const interpolatedPosition = this.collision.interpolatedPosition;
		if (isFinite(interpolatedPosition.x) && isFinite(interpolatedPosition.y) && isFinite(interpolatedPosition.z))
		{
			this.position.set(interpolatedPosition.x, interpolatedPosition.y, interpolatedPosition.z);
		}

		const interpolatedQuaternion = this.collision.interpolatedQuaternion;
		const quaternionLengthSq = interpolatedQuaternion.x * interpolatedQuaternion.x + interpolatedQuaternion.y * interpolatedQuaternion.y +
			interpolatedQuaternion.z * interpolatedQuaternion.z + interpolatedQuaternion.w * interpolatedQuaternion.w;
		if (isFinite(quaternionLengthSq) && quaternionLengthSq > 0.000001)
		{
			this.quaternion.set(
				interpolatedQuaternion.x,
				interpolatedQuaternion.y,
				interpolatedQuaternion.z,
				interpolatedQuaternion.w
			).normalize();
		}

		this.seats.forEach((seat: VehicleSeat) => {
			seat.update(timeStep);
		});

		for (let i = 0; i < this.rayCastVehicle.wheelInfos.length; i++)
		{
			this.rayCastVehicle.updateWheelTransform(i);
			let transform = this.rayCastVehicle.wheelInfos[i].worldTransform;

			let wheelObject = this.wheels[i].wheelObject;
			const wheelPositionFinite = isFinite(transform.position.x) && isFinite(transform.position.y) && isFinite(transform.position.z);
			const wheelRotation = transform.quaternion;
			const wheelRotationLengthSq = wheelRotation.x * wheelRotation.x + wheelRotation.y * wheelRotation.y +
				wheelRotation.z * wheelRotation.z + wheelRotation.w * wheelRotation.w;
			if (wheelPositionFinite) wheelObject.position.copy(Utils.threeVector(transform.position));
			if (isFinite(wheelRotationLengthSq) && wheelRotationLengthSq > 0.000001)
			{
				wheelObject.quaternion.copy(Utils.threeQuat(wheelRotation)).normalize();
			}

			let upAxisWorld = new CANNON.Vec3();
			this.rayCastVehicle.getVehicleAxisWorld(this.rayCastVehicle.indexUpAxis, upAxisWorld);
		}

		this.updateMatrixWorld();
	}

	public forceCharacterOut(): void
	{
		if (this.controllingCharacter === undefined || this.controllingCharacter === null) return;
		this.controllingCharacter.modelContainer.visible = true;
		this.controllingCharacter.exitVehicle();
	}

	public onInputChange(): void
	{
		if (this.actions.seat_switch.justPressed && this.controllingCharacter?.occupyingSeat?.connectedSeats.length > 0)
		{
			this.controllingCharacter.modelContainer.visible = true;
			this.controllingCharacter.setState(
				new SwitchingSeats(
					this.controllingCharacter,
					this.controllingCharacter.occupyingSeat,
					this.controllingCharacter.occupyingSeat.connectedSeats[0]
				)
			);
			this.controllingCharacter.stopControllingVehicle();
		}
	}

	public resetControls(): void
	{
		for (const action in this.actions) {
			if (this.actions.hasOwnProperty(action)) {
				this.triggerAction(action, false);
			}
		}
	}

	public allowSleep(value: boolean): void
	{
		this.collision.allowSleep = value;

		if (value === false)
		{
			this.collision.wakeUp();
		}
	}

	public handleKeyboardEvent(event: KeyboardEvent, code: string, pressed: boolean): void
	{
		// Free camera
		if (code === 'KeyC' && pressed === true && event.shiftKey === true)
		{
			this.resetControls();
			this.setFirstPersonView(false);
			this.world.cameraOperator.characterCaller = this.controllingCharacter;
			this.world.inputManager.setInputReceiver(this.world.cameraOperator);
		}
		else if (code === 'KeyR' && pressed === true && event.shiftKey === true)
		{
			this.world.restartScenario();
		}
		else
		{
			for (const action in this.actions) {
				if (this.actions.hasOwnProperty(action)) {
					const binding = this.actions[action];

					if (_.includes(binding.eventCodes, code))
					{
						this.triggerAction(action, pressed);
					}
				}
			}
		}
	}

	public setFirstPersonView(value: boolean): void
	{
		this.firstPerson = value;
		if (this.controllingCharacter !== undefined && this.controllingCharacter !== null) this.controllingCharacter.modelContainer.visible = !value;

		this.world.cameraOperator.firstPersonView = value;
		if (value)
		{
			this.world.cameraOperator.setRadius(0, true);
			this.world.cameraOperator.targetRadius = 0;
			this.world.cameraOperator.radius = 0;
			this.world.cameraOperator.firstPersonYaw = 0;
			this.world.cameraOperator.firstPersonPitch = 0;
		}
		else
		{
			this.world.cameraOperator.firstPersonUp.set(0, 1, 0);
			this.world.cameraOperator.setRadius(3, true);
		}
	}

	public toggleFirstPersonView(): void
	{
		this.setFirstPersonView(!this.firstPerson);
	}
	
	public triggerAction(actionName: string, value: boolean): void
	{
		// Get action and set it's parameters
		let action = this.actions[actionName];

		if (action.isPressed !== value)
		{
			// Set value
			action.isPressed = value;

			// Reset the 'just' attributes
			action.justPressed = false;
			action.justReleased = false;

			// Set the 'just' attributes
			if (value) action.justPressed = true;
			else action.justReleased = true;

			this.onInputChange();

			// Reset the 'just' attributes
			action.justPressed = false;
			action.justReleased = false;
		}
	}

	public handleMouseButton(event: MouseEvent, code: string, pressed: boolean): void
	{
		return;
	}

	public handleMouseMove(event: MouseEvent, deltaX: number, deltaY: number): void
	{
		this.world.cameraOperator.move(deltaX, deltaY);
	}

	public handleMouseWheel(event: WheelEvent, value: number): void
	{
		// Scroll-to-change-time removed. Time scale remains available in Settings.
		void event;
		void value;
	}

	public inputReceiverInit(): void
	{
		this.collision.allowSleep = false;
		this.setFirstPersonView(false);
	}

	public inputReceiverUpdate(timeStep: number): void
	{
		if (this.firstPerson)
		{
			let eyeLocal = new THREE.Vector3(0.25, 0.55, 0);
			if (this.camera !== undefined && this.camera !== null) eyeLocal.copy(this.camera.position);
			eyeLocal.y += 0.08;

			const eyeWorld = eyeLocal.clone().applyQuaternion(this.quaternion).add(this.position);
			const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.quaternion).normalize();
			const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.quaternion).normalize();
			forward.applyAxisAngle(up, this.world.cameraOperator.firstPersonYaw);
			// Recompute right after yaw so pitch stays level with the turned view.
			const right = new THREE.Vector3().crossVectors(up, forward).normalize();
			forward.applyAxisAngle(right, -this.world.cameraOperator.firstPersonPitch * Math.PI / 180);
			const lookTarget = eyeWorld.clone().add(forward);

			this.world.cameraOperator.firstPersonPosition.copy(eyeWorld);
			this.world.cameraOperator.firstPersonLookTarget.copy(lookTarget);
			this.world.cameraOperator.firstPersonUp.copy(up);
		}
		else
		{
			this.world.cameraOperator.target.set(
				this.position.x,
				this.position.y + 0.5,
				this.position.z
			);
		}
	}

	public setPosition(x: number, y: number, z: number): void
	{
		if (!isFinite(x) || !isFinite(y) || !isFinite(z)) return;
		this.collision.position.x = x;
		this.collision.position.y = y;
		this.collision.position.z = z;
	}

	public setSteeringValue(val: number): void
	{
		const safeSteering = isFinite(val) ? val : 0;
		this.wheels.forEach((wheel) =>
		{
			if (wheel.steering) this.rayCastVehicle.setSteeringValue(safeSteering, wheel.rayCastWheelInfoIndex);
		});
	}

	public applyEngineForce(force: number): void
	{
		const safeForce = isFinite(force) ? force : 0;
		this.wheels.forEach((wheel) =>
		{
			if (this.drive === wheel.drive || this.drive === 'awd')
			{
				this.rayCastVehicle.applyEngineForce(safeForce, wheel.rayCastWheelInfoIndex);
			}
		});
	}

	public setBrake(brakeForce: number, driveFilter?: string): void
	{
		const safeBrake = isFinite(brakeForce) ? Math.max(0, brakeForce) : 0;
		this.wheels.forEach((wheel) =>
		{
			if (driveFilter === undefined || driveFilter === wheel.drive)
			{
				this.rayCastVehicle.setBrake(safeBrake, wheel.rayCastWheelInfoIndex);
			}
		});
	}

	/**
	 * Vehicle collision group + player/vehicle collision switch.
	 * World/ramp collision stays on either way; only character↔vehicle is removed.
	 */
	public applyPlayerCollisionFilter(enabled: boolean): void
	{
		this.collision.collisionFilterGroup = CollisionGroups.Vehicles;
		this.collision.collisionFilterMask = enabled ? -1 : ~CollisionGroups.Characters;

		for (const shape of this.collision.shapes)
		{
			shape.collisionFilterGroup = CollisionGroups.Vehicles;
			shape.collisionFilterMask = enabled
				? ~CollisionGroups.TrimeshColliders
				: ~(CollisionGroups.TrimeshColliders | CollisionGroups.Characters);
		}
	}

	/**
	 * Convex hull from the Blender collision boxes + sphere caps. Gives the
	 * chassis sloped corners instead of one big flat box.
	 */
	private addDetailedCarCollision(
		boxes: { position: THREE.Vector3; scale: THREE.Vector3 }[],
		spheres: { position: THREE.Vector3; radius: number }[]): void
	{
		const sorted = boxes.slice().sort((a, b) =>
			(b.scale.x * b.scale.y * b.scale.z) - (a.scale.x * a.scale.y * a.scale.z));
		const main = sorted[0];
		const cabin = sorted.length > 1 ? sorted[1] : main;

		const w = main.scale.x * 0.94;
		const y0 = main.position.y - main.scale.y;
		const y1 = main.position.y + main.scale.y;
		const frontZ = main.position.z + main.scale.z;
		const rearZ = main.position.z - main.scale.z;
		const cabinW = cabin.scale.x * 0.82;
		const roofY = cabin.position.y + cabin.scale.y;
		const hoodZ = cabin.position.z + cabin.scale.z;
		const roofFrontZ = cabin.position.z + cabin.scale.z * 0.25;
		const roofRearZ = cabin.position.z - cabin.scale.z * 0.8;

		const v = [
			new CANNON.Vec3(-w, y0, frontZ), new CANNON.Vec3(w, y0, frontZ),
			new CANNON.Vec3(-w, y1, frontZ), new CANNON.Vec3(w, y1, frontZ),
			new CANNON.Vec3(-w, y1 + 0.05, hoodZ), new CANNON.Vec3(w, y1 + 0.05, hoodZ),
			new CANNON.Vec3(-cabinW, roofY, roofFrontZ), new CANNON.Vec3(cabinW, roofY, roofFrontZ),
			new CANNON.Vec3(-cabinW, roofY - 0.02, roofRearZ), new CANNON.Vec3(cabinW, roofY - 0.02, roofRearZ),
			new CANNON.Vec3(-w, y1 - 0.02, rearZ), new CANNON.Vec3(w, y1 - 0.02, rearZ),
			new CANNON.Vec3(-w, y0, rearZ), new CANNON.Vec3(w, y0, rearZ),
		];

		const rawFaces: number[][] = [
			[0, 1, 3, 2],			// front
			[2, 3, 5, 4],			// hood
			[4, 5, 7, 6],			// windshield
			[6, 7, 9, 8],			// roof
			[8, 9, 11, 10],		// rear glass
			[12, 13, 11, 10],		// rear
			[0, 12, 13, 1],		// underside
			[0, 2, 4, 6, 8, 10, 12],
			[1, 13, 11, 9, 7, 5, 3],
		];

		const centroid = new CANNON.Vec3();
		for (const point of v)
		{
			centroid.x += point.x;
			centroid.y += point.y;
			centroid.z += point.z;
		}
		centroid.scale(1 / v.length, centroid);

		const faces: number[][] = [];
		for (const face of rawFaces)
		{
			const ordered = face.slice();
			const faceCenter = new CANNON.Vec3();
			for (const index of ordered)
			{
				faceCenter.x += v[index].x;
				faceCenter.y += v[index].y;
				faceCenter.z += v[index].z;
			}
			faceCenter.scale(1 / ordered.length, faceCenter);

			const a = v[ordered[0]];
			const b = v[ordered[1]];
			const c = v[ordered[2]];
			const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
			const acx = c.x - a.x, acy = c.y - a.y, acz = c.z - a.z;
			const nx = aby * acz - abz * acy;
			const ny = abz * acx - abx * acz;
			const nz = abx * acy - aby * acx;

			if (nx * (faceCenter.x - centroid.x) + ny * (faceCenter.y - centroid.y) + nz * (faceCenter.z - centroid.z) < 0)
			{
				ordered.reverse();
			}
			faces.push(ordered);
		}

		const hull = new CANNON.ConvexPolyhedron(v, faces as any);
		hull.collisionFilterGroup = CollisionGroups.Vehicles;
		hull.collisionFilterMask = ~CollisionGroups.TrimeshColliders;
		this.collision.addShape(hull);

		// Rounded caps keep bumpers/wheel arches from feeling like flat panels.
		for (const sphere of spheres)
		{
			const shape = new CANNON.Sphere(Math.max(0.05, sphere.radius * 0.75));
			shape.collisionFilterGroup = CollisionGroups.Vehicles;
			shape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;
			this.collision.addShape(shape, new CANNON.Vec3(sphere.position.x, sphere.position.y, sphere.position.z));
		}
	}

	public addToWorld(world: World): void
	{
		if (_.includes(world.vehicles, this))
		{
			console.warn('Adding character to a world in which it already exists.');
		}
		else if (this.rayCastVehicle === undefined)
		{
			console.error('Trying to create vehicle without raycastVehicleComponent');
		}
		else
		{
			this.world = world;
			world.vehicles.push(this);

			// Exclude vehicle visuals from scene LOD culling
			this.traverse((obj) => { obj.userData.noLOD = true; });

			world.graphicsWorld.add(this);
			// world.physicsWorld.addBody(this.collision);
			this.rayCastVehicle.addToWorld(world.physicsWorld);

			this.wheels.forEach((wheel) =>
			{
				world.graphicsWorld.attach(wheel.wheelObject);
			});

			this.materials.forEach((mat) =>
			{
				world.sky.csm.setupMaterial(mat);
			});
		}
	}

	public removeFromWorld(world: World): void
	{
		if (!_.includes(world.vehicles, this))
		{
			console.warn('Removing character from a world in which it isn\'t present.');
		}
		else
		{
			this.world = undefined;
			_.pull(world.vehicles, this);
			world.graphicsWorld.remove(this);
			// world.physicsWorld.remove(this.collision);
			this.rayCastVehicle.removeFromWorld(world.physicsWorld);

			this.wheels.forEach((wheel) =>
			{
				world.graphicsWorld.remove(wheel.wheelObject);
			});
		}
	}

	public readVehicleData(gltf: any): void
	{
		const collisionBoxes: { position: THREE.Vector3; scale: THREE.Vector3 }[] = [];
		const collisionSpheres: { position: THREE.Vector3; radius: number }[] = [];

		gltf.scene.traverse((child) => {

			if (child.isMesh)
			{
				Utils.setupMeshProperties(child);

				if (child.material !== undefined)
				{
					this.materials.push(child.material);
				}
			}

			if (child.hasOwnProperty('userData'))
			{
				if (child.userData.hasOwnProperty('data'))
				{
					if (child.userData.data === 'seat')
					{
						this.seats.push(new VehicleSeat(this, child, gltf));
					}
					if (child.userData.data === 'camera')
					{
						this.camera = child;
					}
					if (child.userData.data === 'wheel')
					{
						this.wheels.push(new Wheel(child));
					}
					if (child.userData.data === 'collision')
					{
						child.visible = false;

						if (this.detailedCarHull)
						{
							if (child.userData.shape === 'box')
							{
								collisionBoxes.push({
									position: child.position.clone(),
									scale: child.scale.clone(),
								});
							}
							else if (child.userData.shape === 'sphere')
							{
								collisionSpheres.push({
									position: child.position.clone(),
									radius: child.scale.x,
								});
							}
						}
						else
						{
							if (child.userData.shape === 'box')
							{
								const shape = new CANNON.Box(new CANNON.Vec3(child.scale.x, child.scale.y, child.scale.z));
								shape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;
								this.collision.addShape(shape, new CANNON.Vec3(child.position.x, child.position.y, child.position.z));
							}
							else if (child.userData.shape === 'sphere')
							{
								const shape = new CANNON.Sphere(child.scale.x);
								shape.collisionFilterGroup = CollisionGroups.TrimeshColliders;
								this.collision.addShape(shape, new CANNON.Vec3(child.position.x, child.position.y, child.position.z));
							}
						}
					}
					if (child.userData.data === 'navmesh')
					{
						child.visible = false;
					}
				}
			}
		});

		if (this.detailedCarHull && collisionBoxes.length > 0)
		{
			this.addDetailedCarCollision(collisionBoxes, collisionSpheres);
		}

		this.applyPlayerCollisionFilter(true);

		if (this.collision.shapes.length === 0)
		{
			console.warn('Vehicle ' + typeof(this) + ' has no collision data.');
		}
		if (this.seats.length === 0)
		{
			console.warn('Vehicle ' + typeof(this) + ' has no seats.');
		}
		else
		{
			this.connectSeats();
		}
	}

	private connectSeats(): void
	{
		for (const firstSeat of this.seats)
		{
			if (firstSeat.connectedSeatsString !== undefined)
			{
				// Get list of connected seat names
				let conn_seat_names = firstSeat.connectedSeatsString.split(';');
				for (const conn_seat_name of conn_seat_names)
				{
					// If name not empty
					if (conn_seat_name.length > 0)
					{
						// Run through seat list and connect seats to this seat,
						// based on this seat's connected seats list
						for (const secondSeat of this.seats)
						{
							if (secondSeat.seatPointObject.name === conn_seat_name) 
							{
								firstSeat.connectedSeats.push(secondSeat);
							}
						}
					}
				}
			}
		}
	}
}