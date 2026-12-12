import * as CANNON from 'cannon';
import * as THREE from 'three';
import * as Utils from '../../core/FunctionLibrary';
import {ICollider} from '../../interfaces/ICollider';
import {Object3D} from 'three';

/** Trimesh colliders are split into square chunks no wider than this (metres)... */
const CHUNK_SIZE = 48;
/** ...and chunks with more triangles than this are split further (dense rocks etc.)... */
const CHUNK_MAX_TRIANGLES = 256;
/** ...down to this size. */
const CHUNK_MIN_SIZE = 12;

export class TrimeshCollider implements ICollider
{
	public mesh: any;
	public options: any;
	/** First chunk, kept for ICollider. Add every body in `bodies` to the physics world. */
	public body: CANNON.Body;
	public bodies: CANNON.Body[] = [];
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
		// preserves nested transforms and scene scaling.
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

		if (geometry.vertices.length === 0 || geometry.faces.length === 0)
		{
			console.warn('TrimeshCollider: mesh has no triangle geometry; collision was skipped.');
			this.body = new CANNON.Body({ mass: options.mass });
			this.body.material = mat;
			this.bodies.push(this.body);
			return;
		}

		// Performance: each chunk becomes its own body, positioned at the centre of its
		// triangles. Cannon's broadphase uses a sphere around the body position, so a
		// collider left at the world origin with world-space vertices looks hundreds of
		// metres wide and gets tested against every moving body in the map. Chunking
		// also keeps each chunk's triangle tree small.
		const verts = geometry.vertices;
		const faces = geometry.faces;
		const bounds = new THREE.Box3().setFromPoints(verts);

		// Quadtree on triangle centres (x/z): split squares that are too wide or too dense.
		const centresX: number[] = [];
		const centresZ: number[] = [];
		const allFaces: number[] = [];
		for (let f = 0; f < faces.length; f++)
		{
			const face = faces[f];
			centresX.push((verts[face.a].x + verts[face.b].x + verts[face.c].x) / 3);
			centresZ.push((verts[face.a].z + verts[face.b].z + verts[face.c].z) / 3);
			allFaces.push(f);
		}
		const chunks: number[][] = [];
		const subdivide = (list: number[], minX: number, minZ: number, size: number) =>
		{
			if (list.length === 0) return;
			if ((size <= CHUNK_SIZE && list.length <= CHUNK_MAX_TRIANGLES) || size <= CHUNK_MIN_SIZE)
			{
				chunks.push(list);
				return;
			}
			const half = size / 2;
			const quads: number[][] = [[], [], [], []];
			for (const f of list)
			{
				const q = (centresX[f] >= minX + half ? 1 : 0) + (centresZ[f] >= minZ + half ? 2 : 0);
				quads[q].push(f);
			}
			subdivide(quads[0], minX, minZ, half);
			subdivide(quads[1], minX + half, minZ, half);
			subdivide(quads[2], minX, minZ + half, half);
			subdivide(quads[3], minX + half, minZ + half, half);
		};
		subdivide(allFaces, bounds.min.x, bounds.min.z, Math.max(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z, 0.001));

		// CANNON ships Trimesh but old TypeScript definitions omit it.
		const Trimesh = (CANNON as any).Trimesh;
		const chunkBounds = new THREE.Box3();
		const centre = new THREE.Vector3();

		chunks.forEach((faceList) =>
		{
			const remap = new Map<number, number>();
			const used: THREE.Vector3[] = [];
			const indices: number[] = [];
			for (const f of faceList)
			{
				const face = faces[f];
				for (const vi of [face.a, face.b, face.c])
				{
					let ni = remap.get(vi);
					if (ni === undefined)
					{
						ni = used.length;
						remap.set(vi, ni);
						used.push(verts[vi]);
					}
					indices.push(ni);
				}
			}

			chunkBounds.setFromPoints(used);
			chunkBounds.getCenter(centre);
			const vertices: number[] = [];
			for (const v of used) vertices.push(v.x - centre.x, v.y - centre.y, v.z - centre.z);

			const body = new CANNON.Body({
				mass: options.mass,
				position: new CANNON.Vec3(centre.x, centre.y, centre.z),
				quaternion: new CANNON.Quaternion(0, 0, 0, 1),
				shape: new Trimesh(vertices, indices)
			});
			body.material = mat;
			this.bodies.push(body);
		});

		this.body = this.bodies[0];
	}
}
