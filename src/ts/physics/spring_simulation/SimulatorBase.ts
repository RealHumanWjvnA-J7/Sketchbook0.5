export abstract class SimulatorBase
{
	public mass: any;
	public damping: any;
	public frameTime: number;
	public offset: number;
	public abstract cache: any[];
	
	constructor(fps: number, mass: number, damping: number)
	{
		this.mass = isFinite(mass) && mass > 0.000001 ? mass : 1;
		this.damping = isFinite(damping) ? damping : 0.5;
		this.frameTime = isFinite(fps) && fps > 0 ? 1 / fps : 1 / 60;
		this.offset = 0;
	}

	public setFPS(value: number): void
	{
		this.frameTime = isFinite(value) && value > 0 ? 1 / value : 1 / 60;
	}

	public lastFrame(): any
	{
		return this.cache[this.cache.length - 1];
	}

	/**
	 * Generates frames between last simulation call and the current one
	 * @param {timeStep} timeStep 
	 */
	public generateFrames(timeStep: number): void
	{
		if (!isFinite(timeStep) || timeStep <= 0 || !isFinite(this.offset)) { this.offset = 0; return; }

		// Update cache. Bound catch-up work after a paused tab / invalid frame;
		// huge accumulated time must not freeze or poison animation physics.
		let totalTimeStep = this.offset + timeStep;
		let framesToGenerate = Math.floor(totalTimeStep / this.frameTime);
		if (!isFinite(framesToGenerate)) { this.offset = 0; return; }
		if (framesToGenerate > 240)
		{
			framesToGenerate = 240;
			this.offset = 0;
		}
		else this.offset = totalTimeStep % this.frameTime;

		// Generate simulation frames
		if (framesToGenerate > 0)
		{
			for (let i = 0; i < framesToGenerate; i++)
			{
				this.cache.push(this.getFrame(i + 1 === framesToGenerate));
			}
			this.cache = this.cache.slice(-2);
		}
	}

	public abstract getFrame(isLastFrame: boolean): any;
	public abstract simulate(timeStep: number): void;
}