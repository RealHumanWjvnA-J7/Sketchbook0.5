import * as CANNON from 'cannon';
import * as THREE from 'three';
import * as Utils from '../../core/FunctionLibrary';
import {ICollider} from '../../interfaces/ICollider';
import {Object3D} from 'three';

export class TrimeshCollider implements ICollider
{
	public mesh: any;
	public options: any;
	public body: CANNON.Body;
	public debugModel: any;

	constructor(mesh: Object3D, options: any)
	{
		const sourceMesh = mesh as THREE.Mesh;
		sourceMesh.updateWorldMatrix(true, false);

		let geometry: THREE.Geometry;
		if ((sourceMesh.geometry as any).isBufferGeometry)
		{
			geometry = new THREE.Geometry();
			(geometry as any).fromBufferGeometry(sourceMesh.geometry);
		}
		else
		{
			geometry = (sourceMesh.geometry as any).clone();
		}

		// Cannon receives world-space triangles. Applying matrixWorld here also
		// preserves nested transforms and scene scaling. Body transform remains
		// identity so it is not applied twice.
		geometry.applyMatrix4(sourceMesh.matrixWorld);
		this.mesh = new THREE.Mesh(geometry);

		let defaults = {
			mass: 0,
			position: new CANNON.Vec3(),
			rotation: new CANNON.Quaternion(0, 0, 0, 1),
			friction: 0.3
		};
		options = Utils.setDefaults(options, defaults);
		this.options = options;

		let mat = new CANNON.Material('triMat');
		mat.friction = options.friction;

		let shape: any = null;
		if (geometry.vertices.length > 0 && geometry.faces.length > 0)
		{
			const vertices: number[] = [];
			const indices: number[] = [];
			for (const vertex of geometry.vertices) vertices.push(vertex.x, vertex.y, vertex.z);
			for (const face of geometry.faces) indices.push(face.a, face.b, face.c);

			// CANNON ships Trimesh but old TypeScript definitions omit it.
			const Trimesh = (CANNON as any).Trimesh;
			shape = new Trimesh(vertices, indices);
		}
		else
		{
			console.warn('TrimeshCollider: mesh has no triangle geometry; collision was skipped.');
		}

		let physBox = new CANNON.Body({
			mass: options.mass,
			position: new CANNON.Vec3(),
			quaternion: new CANNON.Quaternion(0, 0, 0, 1),
			shape: shape || undefined
		});

		physBox.material = mat;
		this.body = physBox;
	}
}
