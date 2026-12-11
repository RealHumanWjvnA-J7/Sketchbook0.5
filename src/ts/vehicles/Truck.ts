import { Car } from './Car';

/**
 * Pickup truck using the supplied Sketchbook truck.glb collision + seat data.
 * Keep car driving; replace the passenger-car hull rebuild with truck collision boxes.
 */
export class Truck extends Car
{
	constructor(gltf: any)
	{
		super(gltf, { carHull: false });
		this.userData.vehicleModel = 'truck';
	}
}
