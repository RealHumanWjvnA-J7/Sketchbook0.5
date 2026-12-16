import * as THREE from 'three';
import * as CANNON from 'cannon';
/**
 * Path planning for walking to a vehicle door.
 *
 * Vehicles (local ones and multiplayer proxies) are known exactly: every body
 * in the Vehicles collision group becomes a convex footprint (its shapes'
 * boxes, projected to XZ and grown by the character radius plus clearance).
 * The walk is planned on a visibility graph around those footprints, which
 * gives the shortest way round a car instead of a grid zig-zag. Static world
 * geometry (walls, containers, rails) is checked lazily with raycasts on the
 * edges the graph actually wants to use; a grid search is the fallback when
 * the graph cannot get through.
 */
export interface Point2 {
    x: number;
    z: number;
}
export interface Footprint {
    /** Convex polygon, counter-clockwise in the XZ plane (x right, z down the screen). */
    points: Point2[];
    body: CANNON.Body;
}
export interface EntryPlan {
    waypoints: THREE.Vector3[];
    length: number;
    /** Point just outside the footprints, in line with the door; null when the door is reachable directly. */
    approach: THREE.Vector3 | null;
    usedFallback: boolean;
    /** False when no route was found and the plan is just a straight line. */
    reachable: boolean;
}
export declare const CHARACTER_RADIUS = 0.25;
/** Footprint growth used for planning: radius plus a little air. */
export declare const PLAN_MARGIN: number;
/** Footprint growth used when checking a shortcut while walking. */
export declare const TIGHT_MARGIN: number;
export declare function flatDistance(a: {
    x: number;
    z: number;
}, b: {
    x: number;
    z: number;
}): number;
/** Andrew's monotone chain. Returns a CCW hull (positive cross product orientation). */
export declare function convexHull(input: Point2[]): Point2[];
/** Grow a convex CCW polygon outward by `amount` (mitred corners, capped). */
export declare function growPolygon(points: Point2[], amount: number): Point2[];
export declare function pointInPolygon(p: Point2, points: Point2[], tolerance?: number): boolean;
/** Length of the part of segment a→b that lies inside the convex polygon (Cyrus–Beck). */
export declare function segmentInsideLength(a: Point2, b: Point2, points: Point2[]): number;
/**
 * Footprints of every vehicle-group body near `center`. One hull per body
 * (cars are convex anyway); aircraft use one hull per shape so the gap under
 * a wing stays open.
 */
export declare function collectFootprints(physicsWorld: CANNON.World, center: Point2, radius: number, feetY: number, margin: number): Footprint[];
/**
 * Raycast against the static world at knee and chest height. Hits on walkable
 * surfaces (ground, ramps) don't count as blocking.
 */
export declare function staticSegmentClear(physicsWorld: CANNON.World, a: THREE.Vector3, b: THREE.Vector3): boolean;
export declare function insideAny(p: Point2, polygons: Point2[][], tolerance?: number): boolean;
/** Path is clear of the (tight) vehicle footprints. Cheap; used every frame while walking. */
export declare function footprintSegmentClear(a: Point2, b: Point2, footprints: Footprint[]): boolean;
/**
 * Plan a walk from `start` (character feet) to the door point `goal`.
 * `targetBody` is the vehicle being entered: when the door is close to the
 * car (it always is), the last leg comes in square to that side of the car.
 * Tries comfortable clearance first, then squeezes (narrow gaps between
 * parked cars or a wall), then a grid search for awkward static geometry.
 */
export declare function planEntryPath(physicsWorld: CANNON.World, start: THREE.Vector3, goal: THREE.Vector3, targetBody: CANNON.Body, options?: {
    checkStatic?: boolean;
    margin?: number;
    allowGrid?: boolean;
}): EntryPlan;
