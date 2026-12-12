import { Car } from './Car';

/** Hatchback using the supplied hatchback.glb collision, wheel, seat, and camera data. */
export class Hatchback extends Car
{
	constructor(gltf: any)
	{
		super(gltf, { carHull: false });
		this.userData.vehicleModel = 'hatchback';
	}
}
