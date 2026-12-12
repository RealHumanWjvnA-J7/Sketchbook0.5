import * as THREE from 'three';

import { World } from '../world/World';
import { Character } from '../characters/Character';
import { IUpdatable } from '../interfaces/IUpdatable';

/**
 * Distance-based level of detail.
 *
 * Rendering LOD hides small / distant meshes.
 * Shadow LOD stops distant meshes from casting / receiving shadows.
 * Physics, sky, ocean, checkpoint, character + vehicle visuals are never culled.
 * Original visibility / shadow flags are restored when LOD is disabled.
 */
export class LODManager implements IUpdatable
{
	public updateOrder: number = 4.4;

	public world: World;

	private originals: WeakMap<THREE.Object3D, { visible: boolean; castShadow: boolean; receiveShadow: boolean }> = new WeakMap();
	private lodHidden: WeakMap<THREE.Object3D, boolean> = new WeakMap();
	private lodShadowDisabled: WeakMap<THREE.Object3D, boolean> = new WeakMap();
	private lodReceiveDisabled: WeakMap<THREE.Object3D, boolean> = new WeakMap();
	private frameCounter: number = 0;

	constructor(world: World)
	{
		this.world = world;
	}

	public update(timeStep: number, unscaledTimeStep?: number): void
	{
		// Run at ~15 Hz independently of game speed; distance LOD doesn't need
		// per-frame evaluation and should keep working when physics timeScale=0.
		const realTimeStep = typeof unscaledTimeStep === 'number' && isFinite(unscaledTimeStep) ? unscaledTimeStep : timeStep;
		this.frameCounter += isFinite(realTimeStep) ? Math.max(0, realTimeStep) : 1 / 15;
		if (this.frameCounter < (1 / 15)) return;
		this.frameCounter = 0;

		const params = this.world.params;
		if (params === undefined) return;

		const objectLOD = params.Object_LOD === true;
		const shadowLOD = params.Shadow_LOD === true;

		if (!objectLOD && !shadowLOD)
		{
			this.restoreAll();
			return;
		}

		const renderDistance = typeof params.Object_Render_Distance === 'number' && isFinite(params.Object_Render_Distance) ? params.Object_Render_Distance : 300;
		const shadowDistance = typeof params.Shadow_LOD_Distance === 'number' && isFinite(params.Shadow_LOD_Distance) ? params.Shadow_LOD_Distance : 120;

		const focusPosition = new THREE.Vector3();
		this.getFocusPosition(focusPosition);

		const worldPos = new THREE.Vector3();
		const worldScale = new THREE.Vector3();
		const geometryCenter = new THREE.Vector3();

		this.world.graphicsWorld.traverse((object) =>
		{
			const mesh = object as THREE.Mesh;
			if (!(mesh instanceof THREE.Mesh)) return;
			if (this.isProtected(mesh)) return;
			if (mesh.userData !== undefined && mesh.userData.noLOD === true) return;

			this.remember(mesh);

			let distance = 0;
			let radius = 0;
			try
			{
				mesh.updateWorldMatrix(true, false);
				mesh.getWorldScale(worldScale);
				const maxScale = Math.max(worldScale.x, worldScale.y, worldScale.z);

				// Large scene meshes often keep their object origin at (0,0,0)
				// while their geometry lives far away. Measure distance from the
				// geometry's bounding-sphere center so we don't cull whole islands.
				if (mesh.geometry !== undefined && mesh.geometry !== null)
				{
					if (mesh.geometry.boundingSphere === null) mesh.geometry.computeBoundingSphere();
					if (mesh.geometry.boundingSphere !== null)
					{
						geometryCenter.copy(mesh.geometry.boundingSphere.center).applyMatrix4(mesh.matrixWorld);
						distance = geometryCenter.distanceTo(focusPosition);
						radius = mesh.geometry.boundingSphere.radius * maxScale;
					}
					else
					{
						mesh.getWorldPosition(worldPos);
						distance = worldPos.distanceTo(focusPosition);
						radius = this.getBoundingRadius(mesh) * maxScale;
					}
				}
				else
				{
					mesh.getWorldPosition(worldPos);
					distance = worldPos.distanceTo(focusPosition);
				}
			}
			catch (e) { return; }

			const effectiveDistance = Math.max(0, distance - radius);

			// ---------- Rendering LOD ----------
			if (objectLOD)
			{
				const baseDistance = Math.max(50, renderDistance);
				const keepSmallObjects = radius < 1.5 ? baseDistance * 0.55 : baseDistance;
				const hideDistance = keepSmallObjects + radius * 2;
				const hide = effectiveDistance > hideDistance;

				if (hide)
				{
					if (mesh.visible !== false) mesh.visible = false;
					this.lodHidden.set(mesh, true);
				}
				else
				{
					if (this.lodHidden.get(mesh) === true)
					{
						const original = this.originals.get(mesh);
						mesh.visible = original !== undefined ? original.visible : true;
						this.lodHidden.set(mesh, false);
					}
				}
			}
			else if (this.lodHidden.get(mesh) === true)
			{
				const original = this.originals.get(mesh);
				mesh.visible = original !== undefined ? original.visible : true;
				this.lodHidden.set(mesh, false);
			}

			// ---------- Shadow LOD ----------
			if (shadowLOD)
			{
				const shadowRange = Math.max(10, shadowDistance) + radius;
				const wasShadowDisabled = this.lodShadowDisabled.get(mesh) === true;
				const wasReceiveDisabled = this.lodReceiveDisabled.get(mesh) === true;
				// Hysteresis prevents shadow pop/flicker at the LOD boundary.
				const disableShadow = wasShadowDisabled || wasReceiveDisabled
					? effectiveDistance > shadowRange * 0.9
					: effectiveDistance > shadowRange * 1.05;

				if (disableShadow)
				{
					if (mesh.castShadow) mesh.castShadow = false;
					this.lodShadowDisabled.set(mesh, true);

					if (mesh.receiveShadow) mesh.receiveShadow = false;
					this.lodReceiveDisabled.set(mesh, true);
				}
				else
				{
					if (this.lodShadowDisabled.get(mesh) === true)
					{
						const original = this.originals.get(mesh);
						mesh.castShadow = original !== undefined ? original.castShadow : true;
						this.lodShadowDisabled.set(mesh, false);
					}
					if (this.lodReceiveDisabled.get(mesh) === true)
					{
						const original = this.originals.get(mesh);
						mesh.receiveShadow = original !== undefined ? original.receiveShadow : true;
						this.lodReceiveDisabled.set(mesh, false);
					}
				}
			}
			else
			{
				if (this.lodShadowDisabled.get(mesh) === true)
				{
					const original = this.originals.get(mesh);
					mesh.castShadow = original !== undefined ? original.castShadow : true;
					this.lodShadowDisabled.set(mesh, false);
				}
				if (this.lodReceiveDisabled.get(mesh) === true)
				{
					const original = this.originals.get(mesh);
					mesh.receiveShadow = original !== undefined ? original.receiveShadow : true;
					this.lodReceiveDisabled.set(mesh, false);
				}
			}
		});
	}

	/** Per-client LOD is centred on the local player, never on the render camera. */
	private getFocusPosition(target: THREE.Vector3): void
	{
		const receiver = this.world.inputManager?.inputReceiver as any;
		let character: Character = null;

		if (receiver !== undefined && receiver !== null)
		{
			if (receiver.characterCapsule !== undefined) character = receiver as Character;
			else if (receiver.controllingCharacter !== undefined && receiver.controllingCharacter !== null)
			{
				character = receiver.controllingCharacter as Character;
			}
		}
		if (character === null && this.world.characters.length > 0) character = this.world.characters[0];

		if (character !== null)
		{
			character.getWorldPosition(target);
			if (isFinite(target.x) && isFinite(target.y) && isFinite(target.z)) return;
		}

		// Only scenes with no player (for example, a menu scene) may use camera LOD.
		this.world.camera.getWorldPosition(target);
	}

	private remember(mesh: THREE.Mesh): void
	{
		if (!this.originals.has(mesh))
		{
			this.originals.set(mesh, {
				visible: mesh.visible,
				castShadow: mesh.castShadow,
				receiveShadow: mesh.receiveShadow,
			});
		}
	}

	private restoreAll(): void
	{
		this.world.graphicsWorld.traverse((object) =>
		{
			const mesh = object as THREE.Mesh;
			if (!(mesh instanceof THREE.Mesh)) return;
			const original = this.originals.get(mesh);
			if (original === undefined) return;

			if (this.lodHidden.get(mesh) === true)
			{
				mesh.visible = original.visible;
				this.lodHidden.set(mesh, false);
			}
			if (this.lodShadowDisabled.get(mesh) === true)
			{
				mesh.castShadow = original.castShadow;
				this.lodShadowDisabled.set(mesh, false);
			}
			if (this.lodReceiveDisabled.get(mesh) === true)
			{
				mesh.receiveShadow = original.receiveShadow;
				this.lodReceiveDisabled.set(mesh, false);
			}
		});
	}

	private getBoundingRadius(mesh: THREE.Mesh): number
	{
		if (mesh.geometry === undefined || mesh.geometry === null) return 0;
		if (mesh.geometry.boundingSphere === null) mesh.geometry.computeBoundingSphere();
		if (mesh.geometry.boundingSphere === null) return 0;
		return mesh.geometry.boundingSphere.radius || 0;
	}

	private isProtected(mesh: THREE.Mesh): boolean
	{
		if (mesh.userData !== undefined && mesh.userData.data === 'physics') return true;

		let node: THREE.Object3D = mesh;
		while (node !== undefined && node !== null)
		{
			if (node.userData !== undefined && node.userData.noLOD === true) return true;
			const name = (node.name || '').toLowerCase();
			if (
				name.indexOf('checkpoint') !== -1 ||
				name.indexOf('race') !== -1 ||
				name.indexOf('ocean') !== -1 ||
				name === 'plane003' ||
				name.indexOf('sky') !== -1
			) return true;
			node = node.parent;
		}

		const meshName = (mesh.name || '').toLowerCase();
		if (meshName.indexOf('wheel') !== -1 || meshName.indexOf('steering') !== -1) return true;

		// Protect materials tagged as ocean/sky
		const material = mesh.material as THREE.Material;
		if (material !== undefined && material !== null && !Array.isArray(material) && material.name === 'ocean') return true;

		return false;
	}
}
