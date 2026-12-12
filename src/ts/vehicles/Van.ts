import { Car } from './Car';

/** Van using the supplied van.glb collision, wheel, seat, and camera data. */
export class Van extends Car
{
	constructor(gltf: any)
	{
		super(gltf, { carHull: false });
		this.userData.vehicleModel = 'van';
	}
}
