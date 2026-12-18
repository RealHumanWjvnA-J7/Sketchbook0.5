import * as CANNON from 'cannon';

import { Vehicle } from './Vehicle';
import { IControllable } from '../interfaces/IControllable';
import { KeyBinding } from '../core/KeyBinding';
import * as THREE from 'three';
import * as Utils from '../core/FunctionLibrary';
import { SpringSimulator } from '../physics/spring_simulation/SpringSimulator';
import { World } from '../world/World';
import { EntityType } from '../enums/EntityType';

function carHandlingSetup(overrides?: any): any
{
	const setup = {
		radius: 0.25,
		suspensionStiffness: 20,
		suspensionRestLength: 0.35,
		maxSuspensionTravel: 1,
		frictionSlip: 0.8,
		dampingRelaxation: 2,
		dampingCompression: 2,
		rollInfluence: 0.8,
		carHull: true
	};

	if (overrides !== undefined)
	{
		for (const key in overrides)
		{
			if (overrides.hasOwnProperty(key)) setup[key] = overrides[key];
		}
	}

	return setup;
}

export class Car extends Vehicle implements IControllable
{
	public entityType: EntityType = EntityType.Car;
	public drive: string = 'awd';
	public engineForce: number = 500;
	public maxSpeedScale: number = 1;
	public controllerSteering: number = 0;	// analog -1.5..1.5; keyboard remains ORed in physicsPreStep
	get speed(): number {
		return this._speed;
	}
	private _speed: number = 0;

	// private wheelsDebug: THREE.Mesh[] = [];
	private steeringWheel: THREE.Object3D;
	private airSpinTimer: number = 0;

	private steeringSimulator: SpringSimulator;
	private gear: number = 1;

	// Transmission
	private shiftTimer: number;
	private timeToShift: number = 0.2;

	private canTiltForwards: boolean = false;
	private characterWantsToExit: boolean = false;
	/** Whether the player was already braking when they asked to get out (so we don't release their brake). */
	private brakeHeldByPlayer: boolean = false;

	constructor(gltf: any, handlingSetup?: any)
	{
		super(gltf, carHandlingSetup(handlingSetup));

		this.userData.vehicleModel = 'car';
		this.readCarData(gltf);

		this.collision.preStep = (body: CANNON.Body) => { this.physicsPreStep(body, this); };

		this.actions = {
			'throttle': new KeyBinding('KeyW'),
			'reverse': new KeyBinding('KeyS'),
			'brake': new KeyBinding('Space'),
			'left': new KeyBinding('KeyA'),
			'right': new KeyBinding('KeyD'),
			'jump': new KeyBinding(),	// controller Y; keyboard can call triggerAction('jump')
			'resetFlip': new KeyBinding('KeyR'),
			'exitVehicle': new KeyBinding('KeyF'),
			'seat_switch': new KeyBinding('KeyX'),
			'view': new KeyBinding('KeyV'),
		};

		this.steeringSimulator = new SpringSimulator(60, 10, 0.6);
	}

	public noDirectionPressed(): boolean
	{
		let result = 
		!this.actions.throttle.isPressed &&
		!this.actions.reverse.isPressed &&
		!this.actions.left.isPressed &&
		!this.actions.right.isPressed;

		return result;
	}

	public update(timeStep: number): void
	{
		super.update(timeStep);

		const tiresHaveContact = this.rayCastVehicle.numWheelsOnGround > 0;

		// Air spin
		if (!tiresHaveContact)
		{
			// Timer grows when car is off ground, resets once you touch the ground again
			this.airSpinTimer += timeStep;
			if (!this.actions.throttle.isPressed) this.canTiltForwards = true;
		}
		else
		{
			this.canTiltForwards = false;
			this.airSpinTimer = 0;
		}

		// Engine
		const engineForce = this.engineForce;
		const maxGears = 5;
		const speedScale = this.maxSpeedScale;
		const gearsMaxSpeeds = {
			'R': -4 * speedScale,
			'0': 0,
			'1': 5 * speedScale,
			'2': 9 * speedScale,
			'3': 13 * speedScale,
			'4': 17 * speedScale,
			'5': 22 * speedScale,
		};

		if (this.shiftTimer > 0)
		{
			this.shiftTimer -= timeStep;
			if (this.shiftTimer < 0) this.shiftTimer = 0;
		}
		else
		{
			// Transmission 
			if (this.actions.reverse.isPressed)
			{
				const reverseSpeed = Math.abs(gearsMaxSpeeds['R']);
				const powerFactor = reverseSpeed > 1e-6 ? (gearsMaxSpeeds['R'] - this.speed) / reverseSpeed : 0;
				const force = (engineForce / this.gear) * THREE.MathUtils.clamp(Math.abs(powerFactor), 0, 2);

				this.applyEngineForce(force);
			}
			else
			{
				const denominator = gearsMaxSpeeds[this.gear] - gearsMaxSpeeds[this.gear - 1];
				const rawPowerFactor = denominator > 1e-6 ? (gearsMaxSpeeds[this.gear] - this.speed) / denominator : 0;
				const powerFactor = isFinite(rawPowerFactor) ? rawPowerFactor : 0;

				if (powerFactor < 0.1 && this.gear < maxGears) this.shiftUp();
				else if (this.gear > 1 && powerFactor > 1.2) this.shiftDown();
				else if (this.actions.throttle.isPressed)
				{
					const force = (engineForce / this.gear) * (powerFactor ** 1);
					this.applyEngineForce(-force);
				}
			}
		}

		// Steering
		this.steeringSimulator.simulate(timeStep);
		this.setSteeringValue(this.steeringSimulator.position);
		if (this.steeringWheel !== undefined) this.steeringWheel.rotation.z = -this.steeringSimulator.position * 2;

		// No automatic flip recovery — players can reset with R (resetFlip).

		// Getting out
		if (this.characterWantsToExit && this.controllingCharacter !== undefined && this.controllingCharacter.charState.canLeaveVehicles)
		{
			let speed = this.collision.velocity.length();

			if (speed > 0.1 && speed < 4)
			{
				this.triggerAction('brake', true);
			}
			else
			{
				this.characterWantsToExit = false;
				if (this.actions.brake.isPressed && !this.brakeHeldByPlayer) this.triggerAction('brake', false);
				this.forceCharacterOut();
			}
		}
	}

	/** Reset car upright in place (no automatic flip recovery). */
	/** Lift the chassis vertically when at least one wheel is on the ground. */
	public jumpVehicle(jumpSpeed: number = 4.8): void
	{
		if (this.rayCastVehicle.numWheelsOnGround <= 0) return;
		if (!isFinite(jumpSpeed)) jumpSpeed = 4.8;
		const body = this.collision;
		body.velocity.y += Math.max(0, jumpSpeed);
		body.position.y += .03;
		(body as any).previousPosition.y += .03;
		body.interpolatedPosition.y += .03;
		body.wakeUp();
	}

	public resetFlip(): void
	{
		const body = this.collision;
		const currentQuaternion = Utils.threeQuat(body.quaternion);
		const euler = new THREE.Euler().setFromQuaternion(currentQuaternion, 'YXZ');
		const upright = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), euler.y);
		const cannonUpright = Utils.cannonQuat(upright);

		body.quaternion.copy(cannonUpright);
		(body as any).previousQuaternion.copy(cannonUpright);
		body.interpolatedQuaternion.copy(cannonUpright);
		body.angularVelocity.setZero();

		// Lift slightly so the recovered car isn't inside the ground
		body.position.y += 0.35;
		body.previousPosition.y += 0.35;
		body.interpolatedPosition.y += 0.35;

		body.wakeUp();
	}

	public shiftUp(): void
	{
		this.gear++;
		this.shiftTimer = this.timeToShift;

		this.applyEngineForce(0);
	}

	public shiftDown(): void
	{
		this.gear--;
		this.shiftTimer = this.timeToShift;

		this.applyEngineForce(0);
	}

	public physicsPreStep(body: CANNON.Body, car: Car): void
	{
		// Constants
		const quat = Utils.threeQuat(body.quaternion);
		const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(quat);
		const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
		const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);

		// Measure speed
		const measuredSpeed = this.collision.velocity.dot(Utils.cannonVector(forward));
		this._speed = isFinite(measuredSpeed) ? measuredSpeed : 0;

		// Air spin
		// It takes 2 seconds until you have max spin air control since you leave the ground
		let airSpinInfluence = THREE.MathUtils.clamp(this.airSpinTimer / 2, 0, 1);
		airSpinInfluence *= THREE.MathUtils.clamp(Math.abs(this.speed), 0, 1);
		
		const flipSpeedFactor = THREE.MathUtils.clamp(1 - Math.abs(this.speed), 0, 1);
		const upFactor = (up.dot(new THREE.Vector3(0, -1, 0)) / 2) + 0.5;
		const flipOverInfluence = flipSpeedFactor * upFactor * 3;

		const maxAirSpinMagnitude = 2.0;
		const airSpinAcceleration = 0.15;
		const angVel = this.collision.angularVelocity;

		const spinVectorForward = Utils.cannonVector(forward.clone());
		const spinVectorRight = Utils.cannonVector(right.clone());

		const effectiveSpinVectorForward = Utils.cannonVector(forward.clone().multiplyScalar(airSpinAcceleration * (airSpinInfluence + flipOverInfluence)));
		const effectiveSpinVectorRight = Utils.cannonVector(right.clone().multiplyScalar(airSpinAcceleration * (airSpinInfluence)));

		// Right
		if (this.actions.right.isPressed && !this.actions.left.isPressed) {
			if (angVel.dot(spinVectorForward) < maxAirSpinMagnitude) {
				angVel.vadd(effectiveSpinVectorForward, angVel);
			}
		} else
		// Left
		if (this.actions.left.isPressed && !this.actions.right.isPressed) {
			if (angVel.dot(spinVectorForward) > -maxAirSpinMagnitude) {
				angVel.vsub(effectiveSpinVectorForward, angVel);
			}
		}

		// Forwards
		if (this.canTiltForwards && this.actions.throttle.isPressed && !this.actions.reverse.isPressed) {
			if (angVel.dot(spinVectorRight) < maxAirSpinMagnitude) {
				angVel.vadd(effectiveSpinVectorRight, angVel);
			}
		} else
		// Backwards
		if (this.actions.reverse.isPressed && !this.actions.throttle.isPressed) {
			if (angVel.dot(spinVectorRight) > -maxAirSpinMagnitude) {
				angVel.vsub(effectiveSpinVectorRight, angVel);
			}
		}

		// Steering. Compare horizontal travel against horizontal heading; slope
		// pitch and a stationary vehicle must not create bogus drift correction.
		const velocity = new CANNON.Vec3().copy(this.collision.velocity);
		velocity.y = 0;
		const horizontalForward = forward.clone();
		horizontalForward.y = 0;
		if (velocity.norm2() > 1e-8) velocity.normalize(); else velocity.set(0, 0, 0);
		if (horizontalForward.lengthSq() > 1e-8) horizontalForward.normalize(); else horizontalForward.set(0, 0, 1);
		let driftCorrection = velocity.norm2() > 1e-8
			? Utils.getSignedAngleBetweenVectors(Utils.threeVector(velocity), horizontalForward)
			: 0;

		const maxSteerVal = .8;
		let speedFactor = THREE.MathUtils.clamp(Math.abs(this.speed) * 0.3, 1, 100);
		const controllerSteering = isFinite(this.controllerSteering) ? THREE.MathUtils.clamp(this.controllerSteering, -1.5, 1.5) : 0;
		const keyboardSteering = (this.actions.right.isPressed ? 1 : 0) - (this.actions.left.isPressed ? 1 : 0);
		const steeringInput = THREE.MathUtils.clamp(controllerSteering + keyboardSteering, -1.5, 1.5);
		const magnitude = THREE.MathUtils.clamp(Math.abs(steeringInput), 0, 1.5);
		const steeringBound = maxSteerVal * magnitude;
		const steeringAmount = maxSteerVal * magnitude / speedFactor;

		if (steeringInput > .01)
		{
			let steering = Math.min(-steeringAmount, -driftCorrection);
			this.steeringSimulator.target = THREE.MathUtils.clamp(steering, -steeringBound, steeringBound);
		}
		else if (steeringInput < -.01)
		{
			let steering = Math.max(steeringAmount, -driftCorrection);
			this.steeringSimulator.target = THREE.MathUtils.clamp(steering, -steeringBound, steeringBound);
		}
		else this.steeringSimulator.target = 0;

		// Update doors
		this.seats.forEach((seat) => {
			seat.door?.preStepCallback();
		});
	}

	public resetControls(): void
	{
		super.resetControls();
		this.characterWantsToExit = false;
		// Analog steering is also written by the AI driver; don't hand it on to the next driver.
		this.controllerSteering = 0;
	}

	public onInputChange(): void {
		super.onInputChange();

		const brakeForce = 1000000;

		if (this.actions.jump !== undefined && this.actions.jump.justPressed)
		{
			this.jumpVehicle();
		}
		if (this.actions.resetFlip !== undefined && this.actions.resetFlip.justPressed)
		{
			this.resetFlip();
		}
		// A tap is enough: the car brakes to a stop, then the driver gets out. Throttle or reverse cancels.
		if (this.actions.exitVehicle.justPressed)
		{
			this.brakeHeldByPlayer = this.actions.brake.isPressed;
			this.characterWantsToExit = true;
		}
		if (this.characterWantsToExit && (this.actions.throttle.justPressed || this.actions.reverse.justPressed))
		{
			this.characterWantsToExit = false;
			if (!this.brakeHeldByPlayer) this.triggerAction('brake', false);
		}
		if (this.actions.throttle.justReleased || this.actions.reverse.justReleased)
		{
			this.applyEngineForce(0);
		}
		if (this.actions.brake.justPressed)
		{
			this.setBrake(brakeForce);
		}
		if (this.actions.brake.justReleased)
		{
			this.setBrake(0);
		}
		if (this.actions.view.justPressed)
		{
			this.toggleFirstPersonView();
		}
	}

	public inputReceiverInit(): void
	{
		super.inputReceiverInit();

		this.world.updateControls([
			{
				keys: ['W', 'S'],
				desc: 'Drive, brake and reverse'
			},
			{
				keys: ['A', 'D'],
				desc: 'Steer'
			},
			{
				keys: ['Space'],
				desc: 'Handbrake'
			},
			{
				keys: ['V'],
				desc: 'Change camera'
			},
			{
				keys: ['R'],
				desc: 'Flip upright'
			},
			{
				keys: ['F'],
				desc: 'Get out'
			},
			{
				keys: ['Shift', '+', 'R'],
				desc: 'Restart the map'
			},
			{
				keys: ['Shift', '+', 'C'],
				desc: 'Free camera'
			},
		]);
	}

	public readCarData(gltf: any): void
	{
		gltf.scene.traverse((child: THREE.Object3D) => {
			if (child.hasOwnProperty('userData'))
			{
				if (child.userData.hasOwnProperty('data'))
				{
					if (child.userData.data === 'steering_wheel')
					{
						this.steeringWheel = child;
					}
				}
			}
		});
	}
}