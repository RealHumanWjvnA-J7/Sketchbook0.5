import * as THREE from 'three';
import * as CANNON from 'cannon';
import * as Utils from '../../core/FunctionLibrary';

import { FollowTarget } from './FollowTarget';
import { ICharacterAI } from '../../interfaces/ICharacterAI';
import { PathNode } from '../../world/PathNode';
import { Vehicle } from '../../vehicles/Vehicle';

export class FollowPath extends FollowTarget implements ICharacterAI
{
	public nodeRadius: number;
	public reverse: boolean = false;

	private staleTimer: number = 0;
	private targetNode: PathNode;

	constructor(firstNode: PathNode, nodeRadius: number)
	{
		super(firstNode.object, 0);
		this.nodeRadius = nodeRadius;
		this.targetNode = firstNode;
	}

	public update(timeStep: number): void
	{
		super.update(timeStep);

		// Todo only compute once in followTarget
		let source = new THREE.Vector3();
		let target = new THREE.Vector3();
		this.character.getWorldPosition(source);
		this.target.getWorldPosition(target);
		let viewVector = new THREE.Vector3().subVectors(target, source);
		viewVector.y = 0;

		let nextWorldPosition = new THREE.Vector3();
		let currentWorldPosition = new THREE.Vector3();
		this.targetNode.nextNode.object.getWorldPosition(nextWorldPosition);
		this.targetNode.object.getWorldPosition(currentWorldPosition);
		let targetToNextNode = nextWorldPosition.sub(currentWorldPosition);
		targetToNextNode.y = 0;
		if (targetToNextNode.lengthSq() > 0.000001) targetToNextNode.normalize(); else targetToNextNode.set(0, 0, 1);
		let slowDownAngle = viewVector.clone().normalize().dot(targetToNextNode);
		let speed = (this.character.controlledObject as unknown as Vehicle).collision.velocity.length();

		// console.log(slowDownAngle, viewVector.length(), speed);
		if ((slowDownAngle < 0.7 && viewVector.length() < 50 && speed > 10))
		{
			this.character.controlledObject.triggerAction('reverse', true);
			this.character.controlledObject.triggerAction('throttle', false);
		}
		else if (this.cornerSpeedExceeded(currentWorldPosition, viewVector.length(), speed))
		{
			this.character.controlledObject.triggerAction('reverse', true);
			this.character.controlledObject.triggerAction('throttle', false);
		}

		if (speed < 1 || (this.character.controlledObject as unknown as Vehicle).rayCastVehicle.numWheelsOnGround === 0) this.staleTimer += timeStep;
		else this.staleTimer = 0;
		if (this.staleTimer > 5)
		{
			let worldPos = new THREE.Vector3();
			this.targetNode.object.getWorldPosition(worldPos);
			worldPos.y += 3;
			(this.character.controlledObject as unknown as Vehicle).collision.position = Utils.cannonVector(worldPos);
			(this.character.controlledObject as unknown as Vehicle).collision.interpolatedPosition = Utils.cannonVector(worldPos);
			(this.character.controlledObject as unknown as Vehicle).collision.angularVelocity = new CANNON.Vec3();
			(this.character.controlledObject as unknown as Vehicle).collision.velocity = new CANNON.Vec3();

			// Face along the path (towards the node after the target), not the spawn heading,
			// so the car doesn't have to turn around after being put back on the track.
			const collision = (this.character.controlledObject as unknown as Vehicle).collision;
			const ahead = new THREE.Vector3();
			(this.reverse ? this.targetNode.previousNode : this.targetNode.nextNode).object.getWorldPosition(ahead);
			ahead.sub(worldPos);
			if (ahead.x * ahead.x + ahead.z * ahead.z > 0.0001)
			{
				collision.quaternion.setFromEuler(0, Math.atan2(ahead.x, ahead.z), 0);
			}
			else
			{
				collision.quaternion.copy(collision.initQuaternion);
			}
			collision.interpolatedQuaternion.copy(collision.quaternion);
			collision.aabbNeedsUpdate = true;
			this.staleTimer = 0;
		}

		// A car that ran wide past the target node would otherwise turn round to chase it.
		let passedTarget = false;
		const behindNode = this.reverse ? this.targetNode.nextNode : this.targetNode.previousNode;
		if (behindNode !== undefined && viewVector.length() < this.nodeRadius * 2.5)
		{
			const behind = new THREE.Vector3();
			behindNode.object.getWorldPosition(behind);
			const incoming = new THREE.Vector3(currentWorldPosition.x - behind.x, 0, currentWorldPosition.z - behind.z);
			passedTarget = incoming.dot(viewVector) < 0;               // target is now behind along the path
		}

		if (viewVector.length() < this.nodeRadius || passedTarget)
		{
			if (this.reverse)
			{
				super.setTarget(this.targetNode.previousNode.object);
				this.targetNode = this.targetNode.previousNode;
			}
			else
			{
				super.setTarget(this.targetNode.nextNode.object);
				this.targetNode = this.targetNode.nextNode;
			}
		}
	}

	/**
	 * The check above only brakes for turns sharper than ~45° at a node. Tighter bends made of
	 * several smaller turns (a hairpin over 3 nodes) were taken flat out and rolled the car.
	 * Estimates the bend radius at the next few nodes from the heading change between the
	 * segments into and out of each, and asks for braking while too fast to make one in time.
	 * Braking is weak (reverse thrust), so it looks up to six nodes ahead.
	 */
	private cornerSpeedExceeded(targetPosition: THREE.Vector3, distanceToTarget: number, speed: number): boolean
	{
		const step = (node: PathNode) => this.reverse ? node.previousNode : node.nextNode;
		const back = (node: PathNode) => this.reverse ? node.nextNode : node.previousNode;
		const cornerGrip = FollowTarget.carLateralGrip * 0.8;     // arrive with some grip in hand
		const braking = 2;                                         // m/s², what reverse thrust gives in top gear

		let node = this.targetNode;
		let distance = distanceToTarget;
		const behind = new THREE.Vector3();
		const here = targetPosition.clone();
		const ahead = new THREE.Vector3();
		for (let i = 0; i < 6 && node !== undefined; i++)
		{
			const behindNode = back(node);
			const aheadNode = step(node);
			if (behindNode === undefined || aheadNode === undefined) return false;
			behindNode.object.getWorldPosition(behind);
			aheadNode.object.getWorldPosition(ahead);
			const segmentIn = new THREE.Vector3(here.x - behind.x, 0, here.z - behind.z);
			const segmentOut = new THREE.Vector3(ahead.x - here.x, 0, ahead.z - here.z);
			const lengthIn = segmentIn.length();
			const lengthOut = segmentOut.length();
			if (lengthIn > 0.001 && lengthOut > 0.001)
			{
				const turn = segmentIn.angleTo(segmentOut);
				if (turn > 0.01)
				{
					const radius = Math.min(lengthIn, lengthOut) / turn;
					const safeSpeed = Math.max(8, Math.sqrt(cornerGrip * radius));
					const brakingDistance = (speed * speed - safeSpeed * safeSpeed) / (2 * braking);
					if (speed > safeSpeed && distance < brakingDistance + 6) return true;
				}
			}
			distance += lengthOut;
			here.copy(ahead);
			node = aheadNode;
		}
		return false;
	}
}
