/**
 * SketchbookGUI — lightweight custom control panel.
 *
 * Drop-in replacement for the vendored `dat.gui`, implementing the subset of
 * the API Sketchbook uses:
 *   const gui = new SketchbookGUI();
 *   const folder = gui.addFolder('Name'); folder.open();
 *   folder.add(params, 'key');                    // boolean / number / string / function
 *   folder.add(params, 'key', min, max);          // number range
 *   controller.listen(); controller.onChange(fn);
 *   gui.open();
 */

export interface GUIOption
{
	label: string;
	value: any;
}

export type GUIChangeHandler = (value: any) => void;

export class GUIController
{
	public object: any;
	public property: string;
	public min: number = null;
	public max: number = null;
	public stepSize: number = null;
	public listening: boolean = false;
	public folder: GUIFolder;
	public rowElement: HTMLElement;
	public widget: HTMLElement;
	public labelElement: HTMLLabelElement;
	public options: GUIOption[] = [];
	public kind: 'boolean' | 'number' | 'numberRange' | 'string' | 'options' | 'function' | 'unknown';

	private changeHandlers: GUIChangeHandler[] = [];

	constructor(folder: GUIFolder, object: any, property: string, min?: number, max?: number, options?: GUIOption[])
	{
		this.options = options || [];
		this.folder = folder;
		this.object = object;
		this.property = property;
		this.min = min === undefined ? null : min;
		this.max = max === undefined ? null : max;

		this.rowElement = document.createElement('div');
		this.rowElement.className = 'sb-gui-row';

		this.labelElement = document.createElement('label');
		this.labelElement.className = 'sb-gui-label';
		this.labelElement.textContent = prettyName(property);
		this.rowElement.appendChild(this.labelElement);

		const value = object[property];
		const type = typeof value;

		if (this.options.length > 0)
		{
			this.kind = 'options';
			const select = document.createElement('select');
			select.className = 'sb-gui-select';
			for (const option of this.options)
			{
				const item = document.createElement('option');
				item.value = String(option.value);
				item.textContent = option.label;
				select.appendChild(item);
			}
			select.value = String(value);
			select.addEventListener('change', () => {
				const raw = select.value;
				const match = this.options.find((o) => String(o.value) === raw);
				const v = match !== undefined ? match.value : value;
				this.object[this.property] = v;
				this.emitChange(v);
			});
			this.rowElement.appendChild(select);
			this.widget = select;
		}
		else if (type === 'function')
		{
			this.kind = 'function';
			this.rowElement.classList.add('sb-gui-row-button');

			const button = document.createElement('button');
			button.type = 'button';
			button.className = 'sb-gui-button';
			button.textContent = prettyName(property);
			button.addEventListener('click', () => {
				const fn = this.object[this.property];
				if (typeof fn === 'function') fn.call(this.object);
				this.emitChange(true);
			});
			this.rowElement.removeChild(this.labelElement);
			this.rowElement.appendChild(button);
			this.widget = button;
			this.labelElement = null;
		}
		else if (type === 'boolean')
		{
			this.kind = 'boolean';
			const input = document.createElement('input');
			input.type = 'checkbox';
			input.className = 'sb-gui-checkbox';
			input.checked = !!value;
			input.addEventListener('change', () => {
				this.object[this.property] = input.checked;
				this.emitChange(input.checked);
			});
			this.rowElement.appendChild(input);
			this.widget = input;
			// clicking label toggles checkbox
			this.labelElement.addEventListener('click', () => { input.click(); });
		}
		else if (type === 'number')
		{
			const hasRange = this.min !== null && this.max !== null;
			this.kind = hasRange ? 'numberRange' : 'number';

			if (hasRange)
			{
				const range = document.createElement('input');
				range.type = 'range';
				range.className = 'sb-gui-range';
				range.min = String(this.min);
				range.max = String(this.max);
				// dat.gui uses `step` implicitly; infer reasonable precision
				const span = this.max - this.min;
				range.step = span <= 1 ? '0.01' : (span <= 10 ? '0.1' : '1');
				range.value = String(value);

				const num = document.createElement('input');
				num.type = 'number';
				num.className = 'sb-gui-number';
				num.min = String(this.min);
				num.max = String(this.max);
				num.step = range.step;
				num.value = String(roundForDisplay(value));

				const applyValue = (raw: number, source: HTMLElement) =>
				{
					if (isNaN(raw)) return;
					let v = raw;
					if (this.min !== null) v = Math.max(this.min, v);
					if (this.max !== null) v = Math.min(this.max, v);
					this.object[this.property] = v;
					if (source !== range) range.value = String(v);
					if (source !== num) num.value = String(roundForDisplay(v));
					this.emitChange(v);
				};

				range.addEventListener('input', () => applyValue(parseFloat(range.value), range));
				num.addEventListener('input', () => applyValue(parseFloat(num.value), num));
				num.addEventListener('change', () => applyValue(parseFloat(num.value), num));

				const wrap = document.createElement('div');
				wrap.className = 'sb-gui-number-wrap';
				wrap.appendChild(range);
				wrap.appendChild(num);
				this.rowElement.appendChild(wrap);
				this.widget = wrap;
			}
			else
			{
				const num = document.createElement('input');
				num.type = 'number';
				num.className = 'sb-gui-number sb-gui-number-standalone';
				num.value = String(roundForDisplay(value));
				num.addEventListener('change', () => {
					const v = parseFloat(num.value);
					if (isNaN(v)) return;
					this.object[this.property] = v;
					this.emitChange(v);
				});
				this.rowElement.appendChild(num);
				this.widget = num;
			}
		}
		else if (type === 'string')
		{
			this.kind = 'string';
			const input = document.createElement('input');
			input.type = 'text';
			input.className = 'sb-gui-text';
			input.value = value;
			input.addEventListener('change', () => {
				this.object[this.property] = input.value;
				this.emitChange(input.value);
			});
			this.rowElement.appendChild(input);
			this.widget = input;
		}
		else
		{
			this.kind = 'unknown';
			const span = document.createElement('span');
			span.className = 'sb-gui-value';
			span.textContent = String(value);
			this.rowElement.appendChild(span);
			this.widget = span;
		}
	}

	/** Override the label shown for this control (dat.gui's `.name()`). */
	public name(label: string): GUIController
	{
		if (this.labelElement !== null) this.labelElement.textContent = label;
		else if (this.kind === 'function') this.widget.textContent = label;
		return this;
	}

	public onChange(handler: GUIChangeHandler): GUIController
	{
		this.changeHandlers.push(handler);
		return this;
	}

	public step(value: number): GUIController
	{
		this.stepSize = value;
		const range = (this.widget ? this.widget.querySelector('.sb-gui-range') : null) as HTMLInputElement;
		const num = (this.widget ? this.widget.querySelector('.sb-gui-number') : (this.widget as HTMLInputElement)) as HTMLInputElement;
		if (range !== null && range !== undefined) range.step = String(value);
		if (num !== null && num !== undefined && num.type === 'number') num.step = String(value);
		return this;
	}

	public listen(): GUIController
	{
		this.listening = true;
		return this;
	}

	public syncFromObject(): void
	{
		if (this.kind === 'function' || this.kind === 'unknown') return;

		const value = this.object[this.property];
		const active = document.activeElement;

		if (this.kind === 'boolean')
		{
			const input = this.widget as HTMLInputElement;
			const checked = !!value;
			if (input.checked !== checked) input.checked = checked;
		}
		else if (this.kind === 'number' || this.kind === 'numberRange')
		{
			const inputs: HTMLInputElement[] = [];
			if (this.kind === 'numberRange')
			{
				inputs.push((this.widget as HTMLElement).querySelector('.sb-gui-range') as HTMLInputElement);
				inputs.push((this.widget as HTMLElement).querySelector('.sb-gui-number') as HTMLInputElement);
			}
			else inputs.push(this.widget as HTMLInputElement);

			for (let i = 0; i < inputs.length; i++)
			{
				const input = inputs[i];
				if (input === null) continue;
				if (input === active) continue;	// don't fight user editing
				const v = typeof value === 'number' ? value : 0;
				const formatted = input.type === 'range' ? String(v) : String(roundForDisplay(v));
				if (input.value !== formatted) input.value = formatted;
			}
		}
		else if (this.kind === 'options')
		{
			const select = this.widget as HTMLSelectElement;
			const formatted = String(value);
			if (select !== active && select.value !== formatted) select.value = formatted;
		}
		else if (this.kind === 'string')
		{
			const input = this.widget as HTMLInputElement;
			if (input !== active && input.value !== value) input.value = value;
		}
	}

	private emitChange(value: any): void
	{
		for (const handler of this.changeHandlers) handler(value);
		this.folder.root.handleChange(this);
	}
}

export class GUIFolder
{
	public name: string;
	public controllers: GUIController[] = [];
	public folders: GUIFolder[] = [];
	public opened: boolean = false;
	public root: SketchbookGUI;
	public element: HTMLElement;
	public bodyElement: HTMLElement;
	public headerElement: HTMLButtonElement;

	constructor(root: SketchbookGUI, name: string, parentElement: HTMLElement)
	{
		this.root = root;
		this.name = name;

		this.element = document.createElement('section');
		this.element.className = 'sb-gui-folder';

		this.headerElement = document.createElement('button');
		this.headerElement.type = 'button';
		this.headerElement.className = 'sb-gui-folder-header';
		this.headerElement.innerHTML = '<span class="sb-gui-caret"></span><span class="sb-gui-folder-name"></span>';
		(this.headerElement.querySelector('.sb-gui-folder-name') as HTMLElement).textContent = name;
		this.headerElement.addEventListener('click', () => {
			if (this.opened) this.close(); else this.open();
		});

		this.bodyElement = document.createElement('div');
		this.bodyElement.className = 'sb-gui-folder-body';

		this.element.appendChild(this.headerElement);
		this.element.appendChild(this.bodyElement);
		parentElement.appendChild(this.element);

		this.close();
	}

	public add(object: any, property: string, min?: number, max?: number): GUIController
	{
		restoreSavedValue(this.root, object, property, min, max);
		const controller = new GUIController(this, object, property, min, max);
		this.controllers.push(controller);
		this.bodyElement.appendChild(controller.rowElement);
		return controller;
	}

	public addOptions(object: any, property: string, options: GUIOption[]): GUIController
	{
		restoreSavedValue(this.root, object, property);
		const controller = new GUIController(this, object, property, undefined, undefined, options);
		this.controllers.push(controller);
		this.bodyElement.appendChild(controller.rowElement);
		return controller;
	}

	public addFolder(name: string): GUIFolder
	{
		const folder = new GUIFolder(this.root, name, this.bodyElement);
		this.folders.push(folder);
		return folder;
	}

	public open(): GUIFolder
	{
		this.opened = true;
		this.element.classList.add('sb-gui-open');
		this.bodyElement.style.display = 'block';
		return this;
	}

	public close(): GUIFolder
	{
		this.opened = false;
		this.element.classList.remove('sb-gui-open');
		this.bodyElement.style.display = 'none';
		return this;
	}
}

export class SketchbookGUI
{
	public element: HTMLElement;
	public scrollElement: HTMLElement;
	public folders: GUIFolder[] = [];
	public opened: boolean = false;
	public storageKey: string = 'sketchbook.gui.settings';

	public savedSettings: { [key: string]: any } = {};
	/** Values saved with the panel's own settings but edited elsewhere (the Settings menu). */
	public persisted: { object: any, property: string }[] = [];
	private headerElement: HTMLButtonElement;
	private stateElement: HTMLElement;
	private expandedKey: string = 'sketchbook.gui.expanded';
	private lastSavedJson: string = '';
	private lastSaveAt: number = 0;

	constructor()
	{
		this.savedSettings = readSavedSettings(this.storageKey);

		this.element = document.createElement('div');
		this.element.id = 'dat-gui-container';
		this.element.className = 'sketchbook-gui';

		// The header is the show / hide switch: the panel starts folded away to keep the view clear.
		this.headerElement = document.createElement('button');
		this.headerElement.type = 'button';
		this.headerElement.className = 'sb-gui-header';
		const title = document.createElement('span');
		title.className = 'sb-gui-title';
		title.textContent = 'Sandbox';
		this.stateElement = document.createElement('span');
		this.stateElement.className = 'sb-gui-state';
		this.headerElement.appendChild(title);
		this.headerElement.appendChild(this.stateElement);
		this.headerElement.addEventListener('click', () => { if (this.opened) this.close(); else this.open(); });
		this.element.appendChild(this.headerElement);

		this.scrollElement = document.createElement('div');
		this.scrollElement.className = 'sb-gui-scroll';
		this.element.appendChild(this.scrollElement);

		document.body.appendChild(this.element);

		let expanded = false;
		try { expanded = window.localStorage.getItem(this.expandedKey) === '1'; } catch (e) { /* storage unavailable */ }
		this.setExpanded(expanded, false);

		// Sync `.listen()` controllers + externally changed params
		const syncLoop = () =>
		{
			this.sync();
			requestAnimationFrame(syncLoop);
		};
		requestAnimationFrame(syncLoop);
	}

	/** Restore and save `object[property]` with the panel's settings without showing a control for it. */
	public persist(object: any, property: string, min?: number, max?: number): void
	{
		restoreSavedValue(this, object, property, min, max);
		this.persisted.push({ object, property });
	}

	public addFolder(name: string): GUIFolder
	{
		const folder = new GUIFolder(this, name, this.scrollElement);
		this.folders.push(folder);
		return folder;
	}

	public add(object: any, property: string, min?: number, max?: number): GUIController
	{
		return this.getRootFolder().add(object, property, min, max);
	}

	public addOptions(object: any, property: string, options: GUIOption[]): GUIController
	{
		return this.getRootFolder().addOptions(object, property, options);
	}

	private getRootFolder(): GUIFolder
	{
		let rootFolder = this.folders.find((f) => f.name === '') ;
		if (rootFolder === undefined)
		{
			rootFolder = new GUIFolder(this, '', this.scrollElement);
			rootFolder.open();
			this.folders.push(rootFolder);
		}
		return rootFolder;
	}

	public handleChange(controller: GUIController): void
	{
		if (controller.kind === 'function' || controller.kind === 'unknown') return;
		this.save();
	}

	public save(): void
	{
		const data = this.collect();
		const json = JSON.stringify(data);
		this.lastSavedJson = json;
		this.savedSettings = data;
		this.lastSaveAt = Date.now();
		writeSavedSettings(this.storageKey, json);
	}

	public open(): SketchbookGUI
	{
		this.setExpanded(true, true);
		return this;
	}

	public close(): SketchbookGUI
	{
		this.setExpanded(false, true);
		return this;
	}

	private setExpanded(expanded: boolean, remember: boolean): void
	{
		this.opened = expanded;
		this.element.classList.toggle('sb-gui-expanded', expanded);
		document.body.classList.toggle('sandbox-open', expanded);
		this.headerElement.setAttribute('aria-expanded', String(expanded));
		this.stateElement.textContent = expanded ? 'Hide' : 'Show';
		if (remember)
		{
			try { window.localStorage.setItem(this.expandedKey, expanded ? '1' : '0'); } catch (e) { /* storage unavailable */ }
		}
	}

	private collect(): { [key: string]: any }
	{
		const data: { [key: string]: any } = {};
		collectScalarControllers(this.folders, data);
		for (const entry of this.persisted) collectValue(entry.object, entry.property, data);
		return data;
	}

	public sync(): void
	{
		for (const folder of this.folders) syncFolder(folder);
		this.maybeSave();
	}

	public maybeSave(): void
	{
		const data = this.collect();
		const json = JSON.stringify(data);
		if (json === this.lastSavedJson) return;

		const now = Date.now();
		if (now - this.lastSaveAt < 250) return;

		this.lastSavedJson = json;
		this.savedSettings = data;
		this.lastSaveAt = now;
		writeSavedSettings(this.storageKey, json);
	}
}

function collectScalarControllers(folders: GUIFolder[], data: { [key: string]: any }): void
{
	for (const folder of folders)
	{
		for (const controller of folder.controllers)
		{
			if (controller.kind === 'function' || controller.kind === 'unknown') continue;
			collectValue(controller.object, controller.property, data);
		}
		for (const child of folder.folders) collectScalarControllers([child], data);
	}
}

function collectValue(object: any, property: string, data: { [key: string]: any }): void
{
	const value = object[property];
	if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string')
	{
		if (typeof value !== 'number' || isFinite(value)) data[property] = value;
	}
}

/** `Spawn_car` -> `Spawn car`: underscores become spaces, first letter capitalised, the rest left as written. */
function prettyName(property: string): string
{
	const text = property.replace(/_/g, ' ');
	return text.charAt(0).toUpperCase() + text.slice(1);
}

function readSavedSettings(storageKey: string): { [key: string]: any }
{
	try
	{
		const raw = window.localStorage.getItem(storageKey);
		if (raw === null) return {};
		const parsed = JSON.parse(raw);
		if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
		return parsed;
	}
	catch (e) { return {}; }
}

function writeSavedSettings(storageKey: string, json: string): void
{
	try { window.localStorage.setItem(storageKey, json); }
	catch (e) { /* storage unavailable / quota */ }
}

function restoreSavedValue(root: SketchbookGUI, object: any, property: string, min?: number, max?: number): void
{
	const currentValue = object[property];
	const type = typeof currentValue;
	if (type !== 'boolean' && type !== 'number' && type !== 'string') return;

	const saved = root.savedSettings;
	if (saved === undefined || saved === null || !saved.hasOwnProperty(property)) return;

	let incoming = saved[property];
	if (typeof incoming !== type) return;

	if (type === 'number')
	{
		if (!isFinite(incoming)) return;
		if (min !== undefined && min !== null) incoming = Math.max(min, incoming);
		if (max !== undefined && max !== null) incoming = Math.min(max, incoming);
	}

	object[property] = incoming;
}

function syncFolder(folder: GUIFolder): void
{
	for (const controller of folder.controllers) controller.syncFromObject();
	for (const child of folder.folders) syncFolder(child);
}

function roundForDisplay(value: number): number
{
	if (!isFinite(value)) return 0;
	return Math.round(value * 1000) / 1000;
}
