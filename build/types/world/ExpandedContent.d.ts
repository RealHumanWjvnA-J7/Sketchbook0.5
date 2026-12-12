import * as THREE from 'three';
export declare const MAP_CONTENT_ADDITIONS = 3;
/**
 * Adds independent content in empty space. Never scales or rewrites original
 * scene transforms. Three disjoint areas keep all pre-existing map geometry
 * and scenarios byte-for-byte / transform-for-transform unchanged.
 */
export declare function addExpandedContent(root: THREE.Object3D): void;
