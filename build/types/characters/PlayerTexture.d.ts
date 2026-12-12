import * as THREE from 'three';
/** Shared `texture.png`, preserving boxman's original UVs + animations. */
export declare function getPlayerTexture(): THREE.Texture;
/** Replace only base-color textures on every mesh; keep materials + skinning. */
export declare function applyPlayerTexture(root: THREE.Object3D): void;
