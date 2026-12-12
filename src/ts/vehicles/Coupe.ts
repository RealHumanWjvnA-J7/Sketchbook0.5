import { Car } from './Car';

/** Coupe using the supplied coupe.glb collision, wheel, seat, and camera data. */
export class Coupe extends Car
{
	constructor(gltf: any)
	{
		super(gltf, { carHull: false });
		this.userData.vehicleModel = 'coupe';
		this.engineForce = 700;
		this.maxSpeedScale = 1.3;
	}
}
