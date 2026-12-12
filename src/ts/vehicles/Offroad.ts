import { Car } from './Car';

/** Off-road vehicle using the supplied offroad.glb collision, wheel, seat, and camera data. */
export class Offroad extends Car
{
	constructor(gltf: any)
	{
		super(gltf, { carHull: false });
		this.userData.vehicleModel = 'offroad';
	}
}
