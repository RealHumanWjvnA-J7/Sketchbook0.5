/**
 * Flat black / white / greyscale performance counter.
 * Replaces vendored Stats.js panels. API-compatible with begin()/end().
 */
export class FrameCounter
{
	public element: HTMLElement;
	public domElement: HTMLElement;
	public dom: HTMLElement;

	private beginTime: number;
	private prevTime: number;
	private frames: number = 0;

	private fpsValue: number = 0;
	private msValue: number = 0;
	private memValue: number = 0;

	private fpsEl: HTMLElement;
	private msEl: HTMLElement;
	private memEl: HTMLElement = null;
	private graphCanvas: HTMLCanvasElement;
	private graphContext: CanvasRenderingContext2D;
	private history: number[] = [];

	private historyMaxLength: number = 90;

	constructor()
	{
		const now = (performance || Date).now();
		this.beginTime = now;
		this.prevTime = now;

		this.element = document.createElement('div');
		this.element.id = 'statsBox';
		this.element.className = 'frame-counter';
		this.element.style.display = 'none';

		const title = document.createElement('div');
		title.className = 'frame-counter-title';
		title.textContent = 'Performance';
		this.element.appendChild(title);

		const fpsRow = makeRow('FPS');
		this.fpsEl = fpsRow.value;
		this.element.appendChild(fpsRow.row);

		const msRow = makeRow('Frame');
		this.msEl = msRow.value;
		this.element.appendChild(msRow.row);

		// Optional JS heap (Chromium)
		const perfMemory = (performance as any).memory;
		if (perfMemory !== undefined)
		{
			const memRow = makeRow('Memory');
			this.memEl = memRow.value;
			this.element.appendChild(memRow.row);
		}

		this.graphCanvas = document.createElement('canvas');
		this.graphCanvas.className = 'frame-counter-graph';
		this.graphCanvas.width = 180;
		this.graphCanvas.height = 42;
		this.graphCanvas.setAttribute('aria-hidden', 'true');
		this.element.appendChild(this.graphCanvas);
		this.graphContext = this.graphCanvas.getContext('2d');

		document.body.appendChild(this.element);

		this.domElement = this.element;
		this.dom = this.element;
		this.render();
	}

	public begin(): void
	{
		this.beginTime = (performance || Date).now();
	}

	public end(): number
	{
		this.frames++;

		const time = (performance || Date).now();
		const frameMs = Math.max(0, time - this.beginTime);
		this.msValue = frameMs;

		this.history.push(frameMs);
		if (this.history.length > this.historyMaxLength) this.history.shift();

		if (time > this.prevTime + 500)
		{
			this.fpsValue = (this.frames * 1000) / (time - this.prevTime);
			this.prevTime = time;
			this.frames = 0;

			const perfMemory = (performance as any).memory;
			if (perfMemory !== undefined && this.memEl !== null)
			{
				this.memValue = perfMemory.usedJSHeapSize / 1048576;
			}
		}

		this.render();
		return time;
	}

	public update(): number
	{
		this.beginTime = this.end();
		return this.beginTime;
	}

	public addPanel(panel: any): any { return panel; }
	public showPanel(id: number): void { void id; }
	public setMode(id: number): void { void id; }

	private render(): void
	{
		this.fpsEl.textContent = this.fpsValue.toFixed(0);
		this.msEl.textContent = this.msValue.toFixed(1) + ' ms';
		if (this.memEl !== null) this.memEl.textContent = this.memValue.toFixed(0) + ' MB';
		this.drawGraph();
	}

	private drawGraph(): void
	{
		if (this.graphContext === null) return;

		const ctx = this.graphContext;
		const w = this.graphCanvas.width;
		const h = this.graphCanvas.height;

		ctx.clearRect(0, 0, w, h);
		ctx.fillStyle = '#000';
		ctx.fillRect(0, 0, w, h);

		// Greyscale baseline + history (FPS-normalized to frame time scale)
		ctx.strokeStyle = '#333';
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(0, h - 1);
		ctx.lineTo(w, h - 1);
		ctx.stroke();

		if (this.history.length < 2) return;

		let maxValue = 16;
		for (const value of this.history) maxValue = Math.max(maxValue, value);
		maxValue = Math.min(maxValue, 100);

		ctx.strokeStyle = '#f5f5f5';
		ctx.beginPath();
		for (let i = 0; i < this.history.length; i++)
		{
			const x = (i / (this.historyMaxLength - 1)) * w;
			const value = Math.min(this.history[i], maxValue);
			const y = h - (value / maxValue) * (h - 4) - 2;
			if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
		}
		ctx.stroke();

		ctx.strokeStyle = '#666';
		ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
	}
}

function makeRow(labelText: string): { row: HTMLElement; value: HTMLElement }
{
	const row = document.createElement('div');
	row.className = 'frame-counter-row';

	const label = document.createElement('span');
	label.className = 'frame-counter-label';
	label.textContent = labelText;

	const value = document.createElement('span');
	value.className = 'frame-counter-value';
	value.textContent = '—';

	row.appendChild(label);
	row.appendChild(value);
	return { row, value };
}
