import { FollowTarget } from './FollowTarget';
import { ICharacterAI } from '../../interfaces/ICharacterAI';
import { PathNode } from '../../world/PathNode';
export declare class FollowPath extends FollowTarget implements ICharacterAI {
    nodeRadius: number;
    reverse: boolean;
    private staleTimer;
    private targetNode;
    constructor(firstNode: PathNode, nodeRadius: number);
    update(timeStep: number): void;
    /**
     * The check above only brakes for turns sharper than ~45° at a node. Tighter bends made of
     * several smaller turns (a hairpin over 3 nodes) were taken flat out and rolled the car.
     * Estimates the bend radius at the next few nodes from the heading change between the
     * segments into and out of each, and asks for braking while too fast to make one in time.
     * Braking is weak (reverse thrust), so it looks up to six nodes ahead.
     */
    private cornerSpeedExceeded;
}
