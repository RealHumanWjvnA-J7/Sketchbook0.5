import * as THREE from 'three';
import { ICharacterAI } from '../../interfaces/ICharacterAI';
import * as Utils from '../../core/FunctionLibrary';
import { Vehicle } from '../../vehicles/Vehicle';
import { Character } from '../Character';
import { Car } from '../../vehicles/Car';
import { EntityType } from '../../enums/EntityType';

export class FollowTarget implements ICharacterAI
{
	public character: Character;
	public isTargetReached: boolean;

	public target: THREE.Object3D;
	private stopDistance: number;

	constructor(target: THREE.Object3D, stopDistance: number = 1.3)
	{
		this.target = target;
		this.stopDistance = stopDistance;
	}

	/** Sideways acceleration (m/s²) AI drivers steer up to; more rolls the softly sprung cars. */
	public static readonly carLateralGrip: number = 6;

	public setTarget(target: THREE.Object3D): void
	{
		this.target = target;
	}

	/** Distance between the front and rear axles, from the wheel mounting points. */
	protected static wheelBase(car: Car): number
	{
		let front = -Infinity, rear = Infinity;
		car.rayCastVehicle.wheelInfos.forEach((wheel) => {
			front = Math.max(front, wheel.chassisConnectionPointLocal.z);
			rear = Math.min(rear, wheel.chassisConnectionPointLocal.z);
		});
		return front > rear ? front - rear : 2.5;
	}

	public update(timeStep: number): void
	{
		if (this.character.controlledObject !== undefined)
		{
			let source = new THREE.Vector3();
			let target = new THREE.Vector3();

			this.character.getWorldPosition(source);
			this.target.getWorldPosition(target);

			let viewVector = new THREE.Vector3().subVectors(target, source);

			// Follow character
			if (viewVector.length() > this.stopDistance)
			{
				this.isTargetReached = false;
			}
			else
			{
				this.isTargetReached = true;
			}

			let forward = new THREE.Vector3(0, 0, 1).applyQuaternion((this.character.controlledObject as unknown as THREE.Object3D).quaternion);
			viewVector.y = 0;
			const distanceToTarget = viewVector.length();
			viewVector.normalize();
			let angle = Utils.getSignedAngleBetweenVectors(forward, viewVector);

			let goingForward = forward.dot(Utils.threeVector((this.character.controlledObject as unknown as Vehicle).collision.velocity)) > 0;
			let speed = (this.character.controlledObject as unknown as Vehicle).collision.velocity.length();

			if (forward.dot(viewVector) < 0.0)
			{
				this.character.controlledObject.triggerAction('reverse', true);
				this.character.controlledObject.triggerAction('throttle', false);
			}
			else
			{
				this.character.controlledObject.triggerAction('throttle', true);
				this.character.controlledObject.triggerAction('reverse', false);
			}

			if (this.character.controlledObject instanceof Car)
			{
				// Analog steering. Full lock for every small heading error (below) makes the car weave
				// and, at speed, throws it onto its side on ordinary bends.
				const car = this.character.controlledObject;
				const reversing = !(forward.dot(viewVector) > 0 || goingForward);
				let input: number;
				if (reversing || Math.abs(angle) > 1.2)
				{
					input = Math.sign(angle);                                  // well off line: full lock
				}
				else
				{
					// Pure pursuit: the arc that passes through the target, capped at the
					// sideways acceleration the car can hold without rolling.
					const lookAhead = Math.max(8, distanceToTarget);
					const maxCurvature = FollowTarget.carLateralGrip / Math.max(1, speed * speed);
					const wantedCurvature = 2 * Math.sin(angle) / lookAhead;
					const curvature = THREE.MathUtils.clamp(wantedCurvature, -maxCurvature, maxCurvature);
					if (speed > 8 && Math.abs(wantedCurvature) > maxCurvature)
					{
						// Can't make the line at this speed: lift off, and brake if it's well out of reach.
						car.triggerAction('throttle', false);
						if (Math.abs(wantedCurvature) > 2 * maxCurvature) car.triggerAction('reverse', true);
					}
					const wheelAngle = Math.atan(FollowTarget.wheelBase(car) * curvature);
					// Car turns an input of 1 into 0.8 rad / max(1, 0.3 * speed) of wheel angle.
					input = THREE.MathUtils.clamp(wheelAngle * Math.max(1, Math.abs(car.speed) * 0.3) / 0.8, -1, 1);
				}
				car.controllerSteering = reversing ? input : -input;
				car.triggerAction('left', false);
				car.triggerAction('right', false);
			}
			else if (Math.abs(angle) > 0.15)
			{
				if (forward.dot(viewVector) > 0 || goingForward)
				{
					if (angle > 0)
					{
						this.character.controlledObject.triggerAction('left', true);
						this.character.controlledObject.triggerAction('right', false);
					}
					else
					{
						this.character.controlledObject.triggerAction('right', true);
						this.character.controlledObject.triggerAction('left', false);
					}
				}
				else
				{
					if (angle > 0)
					{
						this.character.controlledObject.triggerAction('right', true);
						this.character.controlledObject.triggerAction('left', false);
					}
					else
					{
						this.character.controlledObject.triggerAction('left', true);
						this.character.controlledObject.triggerAction('right', false);
					}
				}
			}
			else
			{
				this.character.controlledObject.triggerAction('left', false);
				this.character.controlledObject.triggerAction('right', false);
			}
		}
		else
		{
			let viewVector = new THREE.Vector3().subVectors(this.target.position, this.character.position);
			this.character.setViewVector(viewVector);

			// Follow character
			if (viewVector.length() > this.stopDistance)
			{
				this.isTargetReached = false;
				this.character.triggerAction('up', true);
			}
			// Stand still
			else
			{
				this.isTargetReached = true;
				this.character.triggerAction('up', false);
	
				// Look at character
				this.character.setOrientation(viewVector);
			}
		}
	}
}