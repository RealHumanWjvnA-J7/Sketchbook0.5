import * as THREE from 'three';
import { VehicleSeat } from '../vehicles/VehicleSeat';
import { Character } from './Character';

export class VehicleEntryInstance
{
	public character: Character;
	public targetSeat: VehicleSeat;
	public entryPoint: THREE.Object3D;
	public wantsToDrive: boolean = false;

	private blockedTime: number = 0;
	private lastHorizontalDistance: number = Number.POSITIVE_INFINITY;
	private avoidanceSide: number = 1;
	private avoidanceSteering: number = 0;
	private approachTime: number = 0;
	private readonly arrivalRadius: number = 0.16;
	private readonly entryHeightTolerance: number = 2;

	constructor(character: Character)
	{
		this.character = character;
	}

	public update(timeStep: number): void
	{
		if (this.entryPoint === null || this.entryPoint === undefined || this.targetSeat === null || this.targetSeat === undefined) return;
		const safeTimeStep = isFinite(timeStep) ? Math.max(0, Math.min(timeStep, 0.1)) : 0;

		let entryPointWorldPos = new THREE.Vector3();
		this.entryPoint.getWorldPosition(entryPointWorldPos);
		if (!isFinite(entryPointWorldPos.x) || !isFinite(entryPointWorldPos.y) || !isFinite(entryPointWorldPos.z)) return;

		let characterWorldPos = new THREE.Vector3();
		this.character.getWorldPosition(characterWorldPos);
		if (!isFinite(characterWorldPos.x) || !isFinite(characterWorldPos.y) || !isFinite(characterWorldPos.z)) return;

		let viewVector = new THREE.Vector3().subVectors(entryPointWorldPos, characterWorldPos);
		const heightDifference = Math.abs(viewVector.y);
		let horizontalDirection = new THREE.Vector3(viewVector.x, 0, viewVector.z);
		const horizontalDistance = horizontalDirection.length();
		if (horizontalDistance > 0.0001) horizontalDirection.normalize(); else horizontalDirection.set(0, 0, 1);
		this.character.setOrientation(horizontalDirection);

		if (this.character.charState.canEnterVehicles && horizontalDistance < this.arrivalRadius && heightDifference < this.entryHeightTolerance)
		{
			this.character.enterVehicle(this.targetSeat, this.entryPoint);
			return;
		}

		// Auto-approach normally walks straight to a door. If an obstacle blocks
		// progress, alternate side-stepping around it and steer back toward the
		// door; cancel safely if the player has moved the goalposts / no route opens.
		this.approachTime += safeTimeStep;
		if (this.approachTime > 15)
		{
			this.character.vehicleEntryInstance = null;
			this.character.triggerAction('up', false);
			return;
		}
		if (horizontalDistance > this.arrivalRadius)
		{
			const progress = this.lastHorizontalDistance - horizontalDistance;
			if (progress < 0.002) this.blockedTime += safeTimeStep;
			else this.blockedTime = Math.max(0, this.blockedTime - safeTimeStep * 2);

			if (this.blockedTime > 0.45)
			{
				this.blockedTime = 0;
				this.avoidanceSide = -this.avoidanceSide;
				this.avoidanceSteering = this.avoidanceSide * 0.72;
			}
		}
		else this.blockedTime = 0;
		this.lastHorizontalDistance = horizontalDistance;

		if (this.avoidanceSteering !== 0)
		{
			const amount = this.avoidanceSteering;
			horizontalDirection.applyAxisAngle(new THREE.Vector3(0, 1, 0), amount);
			this.character.setOrientation(horizontalDirection);
			this.avoidanceSteering *= Math.exp(-safeTimeStep * 4);
			if (Math.abs(this.avoidanceSteering) < 0.02) this.avoidanceSteering = 0;
		}

		// Keep auto-approach moving at normal walking pace. Any explicit player
		// direction cancels vehicleEntryInstance in CharacterStateBase.
		this.character.setArcadeVelocityTarget(0.8);
	}
}
