import * as THREE from 'three';
import { ICharacterAI } from '../../interfaces/ICharacterAI';
import { Character } from '../Character';
import { Car } from '../../vehicles/Car';
export declare class FollowTarget implements ICharacterAI {
    character: Character;
    isTargetReached: boolean;
    target: THREE.Object3D;
    private stopDistance;
    constructor(target: THREE.Object3D, stopDistance?: number);
    /** Sideways acceleration (m/s²) AI drivers steer up to; more rolls the softly sprung cars. */
    static readonly carLateralGrip: number;
    setTarget(target: THREE.Object3D): void;
    /** Distance between the front and rear axles, from the wheel mounting points. */
    protected static wheelBase(car: Car): number;
    update(timeStep: number): void;
}
