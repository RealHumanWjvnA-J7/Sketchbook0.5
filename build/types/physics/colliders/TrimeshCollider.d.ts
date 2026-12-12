import * as CANNON from 'cannon';
import { ICollider } from '../../interfaces/ICollider';
import { Object3D } from 'three';
export declare class TrimeshCollider implements ICollider {
    mesh: any;
    options: any;
    /** First chunk, kept for ICollider. Add every body in `bodies` to the physics world. */
    body: CANNON.Body;
    bodies: CANNON.Body[];
    debugModel: any;
    constructor(mesh: Object3D, options: any);
}
