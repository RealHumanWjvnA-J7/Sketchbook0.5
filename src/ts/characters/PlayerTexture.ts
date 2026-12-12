import * as THREE from 'three';

let playerTexture: THREE.Texture = null;

/** Shared `texture.png`, preserving boxman's original UVs + animations. */
export function getPlayerTexture(): THREE.Texture
{
	if (playerTexture === null)
	{
		playerTexture = new THREE.TextureLoader().load(
			'build/assets/texture.png',
			(texture) => { texture.needsUpdate = true; },
			undefined,
			(error) => { console.error('PlayerTexture: failed to load build/assets/texture.png', error); }
		);
		// glTF UVs use a top-left origin; do not vertically flip texture.png.
		playerTexture.flipY = false;
		playerTexture.encoding = THREE.sRGBEncoding;
		playerTexture.wrapS = THREE.ClampToEdgeWrapping;
		playerTexture.wrapT = THREE.ClampToEdgeWrapping;
		playerTexture.anisotropy = 4;
		playerTexture.name = 'player-texture';
		playerTexture.needsUpdate = true;
	}

	return playerTexture;
}

/** Replace only base-color textures on every mesh; keep materials + skinning. */
export function applyPlayerTexture(root: THREE.Object3D): void
{
	const texture = getPlayerTexture();

	root.traverse((child: any) =>
	{
		if (child.isMesh !== true || child.material === undefined || child.material === null) return;
		const materials = Array.isArray(child.material) ? child.material : [child.material];
		for (const material of materials)
		{
			if (material === null || material === undefined) continue;
			material.map = texture;
			if (material.color !== undefined && material.color !== null && typeof material.color.set === 'function') material.color.set(0xffffff);
			material.needsUpdate = true;
		}
	});
}
