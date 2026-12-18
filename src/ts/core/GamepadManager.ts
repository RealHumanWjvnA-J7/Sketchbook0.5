import { InputManager } from './InputManager';
import { KeyBinding } from './KeyBinding';
import { EntityType } from '../enums/EntityType';
import {
	GamepadLayout, PadButton, PadState, InputSource, AxisSource, PAD_BUTTONS,
	layoutFor, automaticLayout, saveCustomLayout, clearCustomLayout, readPad,
	rawAxis, rawButton, isHatLike, sameSource,
} from './GamepadLayout';

interface ControllerAction
{
	receiver: any;
	name: string;
}

type SetupControl = PadButton | 'LX' | 'LY' | 'RX' | 'RY';

interface SetupStep
{
	control: SetupControl;
	prompt: string;
}

/** The order the in-game setup asks for controls. Sticks are asked for right / down. */
const SETUP_STEPS: SetupStep[] = [
	{ control: 'A', prompt: 'Press A (bottom face button)' },
	{ control: 'B', prompt: 'Press B (right face button)' },
	{ control: 'X', prompt: 'Press X (left face button)' },
	{ control: 'Y', prompt: 'Press Y (top face button)' },
	{ control: 'LB', prompt: 'Press LB (left bumper)' },
	{ control: 'RB', prompt: 'Press RB (right bumper)' },
	{ control: 'LT', prompt: 'Pull LT (left trigger) all the way' },
	{ control: 'RT', prompt: 'Pull RT (right trigger) all the way' },
	{ control: 'View', prompt: 'Press View / Back / Select (small left button)' },
	{ control: 'Menu', prompt: 'Press Menu / Start (small right button)' },
	{ control: 'LS', prompt: 'Click the left stick in' },
	{ control: 'RS', prompt: 'Click the right stick in' },
	{ control: 'Up', prompt: 'Press D-pad up' },
	{ control: 'Down', prompt: 'Press D-pad down' },
	{ control: 'Left', prompt: 'Press D-pad left' },
	{ control: 'Right', prompt: 'Press D-pad right' },
	{ control: 'LX', prompt: 'Push the left stick fully RIGHT' },
	{ control: 'LY', prompt: 'Push the left stick fully DOWN' },
	{ control: 'RX', prompt: 'Push the right stick fully RIGHT' },
	{ control: 'RY', prompt: 'Push the right stick fully DOWN' },
];

export interface ControllerSetupState
{
	active: boolean;
	step: number;
	total: number;
	prompt: string;
	message: string;
	done: boolean;
}

export interface ControllerStatus
{
	connected: boolean;
	id: string;
	mapping: string;
	layoutName: string;
	custom: boolean;
	state: PadState;
	rawButtons: number[];
	rawAxes: number[];
}

interface Snapshot
{
	buttons: number[];
	axes: number[];
}

interface Capture
{
	source?: InputSource;
	axis?: AxisSource;
	restValue: number;
}

/**
 * Controller support for Xbox / XInput pads ("standard" mapping) and for pads the browser
 * doesn't recognise (GameSir K1 FLUX and other HID / Android-mode pads), which are read
 * through a GamepadLayout. Settings → Controller shows a live test and records a layout for
 * any pad by asking for each control in turn.
 */
export class GamepadManager
{
	public inputManager: InputManager;
	public onSetupChanged: (() => void)[] = [];

	private previous: { [name: string]: boolean } = {};
	private previousAxes: { [name: string]: number } = {};
	private heldActions: ControllerAction[] = [];
	private activePadIndex: number = -1;
	private activePadId: string = '';
	private layout: GamepadLayout = null;
	private armedAxes: { [index: number]: boolean } = {};
	private lastActivity: { [index: number]: number } = {};
	private lastRaw: { [index: number]: string } = {};
	private announcedLayout: { [id: string]: boolean } = {};
	private voiceActive: boolean = false;
	private mouseEvent: MouseEvent;
	private status: ControllerStatus = null;

	// In-game setup
	private setupStep: number = -1;
	private setupBaseline: Snapshot = null;
	private setupCaptured: { [control: string]: Capture } = {};
	private setupWaitRelease: Capture = null;
	private setupMessage: string = '';
	private setupDone: boolean = false;

	constructor(inputManager: InputManager)
	{
		this.inputManager = inputManager;
		this.mouseEvent = { preventDefault: () => { /* no-op */ } } as MouseEvent;

		if (typeof window !== 'undefined')
		{
			window.addEventListener('gamepadconnected', (event: any) =>
			{
				const gamepad = event.gamepad as Gamepad;
				console.info('Controller connected: ' + (gamepad.id || 'gamepad') + ' (mapping: ' + (gamepad.mapping || 'none') + ')');
				this.announce('Controller connected: ' + this.shortName(gamepad) + '.');
			});
			window.addEventListener('gamepaddisconnected', (event: any) =>
			{
				const gamepad = event.gamepad as Gamepad;
				console.info('Controller disconnected: ' + (gamepad.id || 'gamepad'));
				if (gamepad.index === this.activePadIndex) this.clearPad();
				if (this.setupStep >= 0) this.cancelSetup('The controller disconnected, so the setup stopped.');
				this.announce('Controller disconnected. Keyboard / mouse remain active.');
			});
		}
	}

	// ------------------------------------------------------------------
	// Frame update
	// ------------------------------------------------------------------

	public update(timeStep: number): void
	{
		const params = this.inputManager.world?.params || {};
		const pad = this.findGamepad();

		if (pad === null)
		{
			if (this.activePadIndex !== -1 || this.heldActions.length > 0) this.releaseHeldActions();
			this.releaseVoice();
			this.clearPadState();
			this.status = null;
			return;
		}

		if (pad.index !== this.activePadIndex || pad.id !== this.activePadId)
		{
			this.releaseHeldActions();
			this.releaseVoice();
			this.clearPadState();
			this.activePadIndex = pad.index;
			this.activePadId = pad.id || '';
			this.layout = layoutFor(pad);
			this.announceLayout(pad);
		}

		const state = readPad(pad, this.layout, this.armedAxes);
		this.status = {
			connected: true,
			id: pad.id || 'gamepad',
			mapping: pad.mapping || '',
			layoutName: this.layout.name,
			custom: this.layout.custom === true,
			state,
			rawButtons: (pad.buttons || []).map((_b, i) => rawButton(pad, i)),
			rawAxes: (pad.axes || []).map((_a, i) => rawAxis(pad, i)),
		};

		// The setup reads raw inputs; nothing else may react to the controller meanwhile.
		if (this.setupStep >= 0)
		{
			this.releaseHeldActions();
			this.updateSetup(pad);
			this.remember(state);
			return;
		}

		if (params.Controller_Enabled === false)
		{
			this.releaseHeldActions();
			this.releaseVoice();
			this.remember(state);
			return;
		}

		const pressed = (name: PadButton): boolean => state.buttons[name] > 0.5;
		const justPressed = (name: PadButton): boolean => pressed(name) && this.previous[name] !== true;
		const justReleased = (name: PadButton): boolean => !pressed(name) && this.previous[name] === true;

		if (this.inputManager.world?.menuManager?.visible === true)
		{
			this.releaseHeldActions();
			this.releaseVoice();
			this.handleMenu(state, justPressed);
			this.remember(state);
			return;
		}

		this.syncHeldActions(this.mapGameplay(state));

		if (justPressed('Up') && this.inputManager.world?.carSpawner !== undefined) this.inputManager.world.carSpawner.toggle();
		if (justPressed('Left') || justPressed('Share')) this.inputManager.world?.menuManager?.toggleChat();
		if (justPressed('LB')) this.inputManager.world?.menuManager?.toggleMenu();
		if (justPressed('Menu') || justPressed('Guide')) this.inputManager.world?.menuManager?.showMainMenu();
		if (justPressed('X')) this.startVoice();
		if (justReleased('X')) this.releaseVoice();

		const receiver = this.inputManager.inputReceiver;
		if (receiver !== undefined && receiver !== null)
		{
			const [rightX, rightY] = this.stick(state.axes.RX, state.axes.RY);
			if (rightX !== 0 || rightY !== 0)
			{
				const safeTimeStep = isFinite(timeStep) ? Math.max(0, Math.min(timeStep, .1)) : 1 / 60;
				// Controller camera has its own speed; keyboard/mouse sensitivity stays untouched.
				const sensitivity = this.controllerSensitivity() * this.cameraSensitivity() * 240;
				const deltaX = rightX * sensitivity * safeTimeStep;
				let deltaY = rightY * sensitivity * safeTimeStep;
				if (params.Controller_Invert_Y === true) deltaY = -deltaY;
				receiver.handleMouseMove(this.mouseEvent, deltaX, deltaY);
			}
		}

		this.remember(state);
	}

	// ------------------------------------------------------------------
	// Public helpers (menus, settings, tests)
	// ------------------------------------------------------------------

	public getStatus(): ControllerStatus { return this.status; }

	public getSetupState(): ControllerSetupState
	{
		const active = this.setupStep >= 0;
		const step = active ? SETUP_STEPS[this.setupStep] : undefined;
		return {
			active,
			step: active ? this.setupStep + 1 : 0,
			total: SETUP_STEPS.length,
			prompt: step !== undefined ? step.prompt : '',
			message: this.setupMessage,
			done: this.setupDone,
		};
	}

	public startSetup(): boolean
	{
		if (this.activePadIndex === -1 || this.status === null)
		{
			this.setupMessage = 'No controller found. Connect it and press any button, then try again.';
			this.emitSetup();
			return false;
		}
		this.releaseHeldActions();
		this.releaseVoice();
		this.setupStep = 0;
		this.setupBaseline = null;
		this.setupCaptured = {};
		this.setupWaitRelease = null;
		this.setupDone = false;
		this.setupMessage = 'Let go of everything, then follow the prompts. Skip anything your controller lacks.';
		this.emitSetup();
		return true;
	}

	public skipSetupStep(): void
	{
		if (this.setupStep < 0) return;
		this.setupWaitRelease = null;
		this.setupMessage = 'Skipped ' + SETUP_STEPS[this.setupStep].control + ' (keeps the automatic mapping).';
		this.advanceSetup();
	}

	public cancelSetup(message: string = 'Setup cancelled. Nothing was changed.'): void
	{
		if (this.setupStep < 0) return;
		this.setupStep = -1;
		this.setupBaseline = null;
		this.setupWaitRelease = null;
		this.setupMessage = message;
		this.setupDone = false;
		this.previous = {};
		this.emitSetup();
	}

	/** Forget the recorded layout for the active controller and use the automatic one. */
	public resetLayout(): void
	{
		const pad = this.activePad();
		if (pad === null) return;
		clearCustomLayout(pad);
		this.layout = automaticLayout(pad);
		this.armedAxes = {};
		this.setupMessage = 'Using the automatic layout (' + this.layout.name + ').';
		this.emitSetup();
	}

	public isButtonPressed(gamepad: Gamepad, index: number): boolean { return rawButton(gamepad, index) > 0.5; }

	public isXboxGamepad(gamepad: Gamepad): boolean
	{
		return gamepad.mapping === 'standard' || /xbox|x-box|xinput|microsoft/i.test(gamepad.id || '');
	}

	public getConnectedGamepads(): string[]
	{
		return this.allPads().map((pad) => pad.id || 'gamepad');
	}

	public releaseHeldActions(): void
	{
		this.syncHeldActions([]);
		for (const target of [this.inputManager.inputReceiver as any, this.gameplayTarget()])
		{
			if (target !== undefined && target !== null && target.controllerSteering !== undefined) target.controllerSteering = 0;
		}
	}

	public releaseControllerActions(): void { this.releaseHeldActions(); }

	public isControllerPressingCode(code: string, receiver: any): boolean
	{
		const controlled = receiver?.controlledObject;
		for (const held of this.heldActions)
		{
			if (held.receiver !== receiver && (controlled === undefined || held.receiver !== controlled)) continue;
			const binding = this.getBinding(receiver, held.name);
			if (binding?.eventCodes !== undefined && binding.eventCodes.indexOf(code) !== -1) return true;
		}
		return false;
	}

	// ------------------------------------------------------------------
	// Pad selection
	// ------------------------------------------------------------------

	private allPads(): Gamepad[]
	{
		if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
		let pads: (Gamepad | null)[];
		try { pads = Array.prototype.slice.call(navigator.getGamepads() || []); } catch (e) { return []; }
		return pads.filter((pad) => pad !== null && pad !== undefined && pad.connected !== false) as Gamepad[];
	}

	private activePad(): Gamepad | null
	{
		return this.allPads().find((pad) => pad.index === this.activePadIndex) || null;
	}

	/**
	 * The controller last used wins, so a phantom device (receivers, virtual pads, a second
	 * HID interface of the same pad) can't hold the slot while the real one is ignored.
	 */
	private findGamepad(): Gamepad | null
	{
		const pads = this.allPads();
		if (pads.length === 0) return null;
		const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
		for (const pad of pads)
		{
			const signature = (pad.buttons || []).map((_b, i) => rawButton(pad, i) > 0.5 ? '1' : '0').join('');
			const previous = this.lastRaw[pad.index];
			if (previous !== undefined && previous !== signature && signature.indexOf('1') !== -1) this.lastActivity[pad.index] = now;
			this.lastRaw[pad.index] = signature;
		}
		let best: Gamepad = null;
		let bestScore = -Infinity;
		for (const pad of pads)
		{
			let score = this.lastActivity[pad.index] || 0;
			if (pad.index === this.activePadIndex) score += 0.5;                        // keep the current one on ties
			if (pad.mapping === 'standard') score += 0.25;
			if ((pad.buttons || []).length < 10 || (pad.axes || []).length < 2) score -= 1e12;   // not a game controller
			if (score > bestScore) { bestScore = score; best = pad; }
		}
		return best;
	}

	// ------------------------------------------------------------------
	// Gameplay
	// ------------------------------------------------------------------

	/**
	 * Who gets controller actions. While driving, the input receiver stays the character and it
	 * forwards keyboard input to `controlledObject`; controller actions must go to the vehicle
	 * the same way, or throttle / steering never reach it.
	 */
	private gameplayTarget(): any
	{
		const receiver = this.inputManager.inputReceiver as any;
		if (receiver === undefined || receiver === null) return null;
		const controlled = receiver.controlledObject;
		return controlled !== undefined && controlled !== null ? controlled : receiver;
	}

	private mapGameplay(state: PadState): ControllerAction[]
	{
		const receiver = this.gameplayTarget();
		if (receiver === null) return [];
		const wanted: ControllerAction[] = [];
		const add = (name: string, pressed: boolean, target: any = receiver) =>
		{
			if (!pressed || target === undefined || target === null || target.actions?.[name] === undefined) return;
			if (!this.containsAction(wanted, { receiver: target, name: name })) wanted.push({ receiver: target, name: name });
		};
		const pressed = (name: PadButton): boolean => state.buttons[name] > 0.5;

		const inVehicle = receiver.actions?.exitVehicle !== undefined;
		const [leftX, leftY] = this.stick(state.axes.LX, state.axes.LY);
		// Eight-way directions from the stick angle (on-foot movement and aircraft are digital).
		const magnitude = Math.sqrt(leftX * leftX + leftY * leftY);
		const dirX = magnitude > 0.05 ? leftX / magnitude : 0;
		const dirY = magnitude > 0.05 ? leftY / magnitude : 0;
		const left = dirX < -0.38;
		const right = dirX > 0.38 || pressed('Right');   // D-pad left is chat, D-pad up the spawner
		const up = dirY < -0.38;
		const down = dirY > 0.38 || pressed('Down');
		const leftTrigger = state.buttons.LT;
		const rightTrigger = state.buttons.RT;

		if (!inVehicle)
		{
			if (receiver.characterCapsule !== undefined)
			{
				add('left', left); add('right', right); add('up', up); add('down', down);
				add('run', pressed('LS'));
				add('jump', pressed('A') || pressed('Y'));
				add('enter', pressed('RB'));
				add('enter_passenger', pressed('B'));
			}
			else if (receiver.actions?.forward !== undefined)
			{
				// Free camera: left stick moves, D-pad right/down moves vertically, LS speeds up.
				add('left', left); add('right', right); add('forward', up); add('back', down);
				add('up', pressed('Right')); add('down', pressed('Down'));
				add('fast', pressed('LS'));
			}
		}
		else if (receiver.entityType === EntityType.Car)
		{
			// Left stick X is analog steering; keyboard steering stays ORed in Car.
			receiver.controllerSteering = clamp(leftX * this.controllerSensitivity(), -1.5, 1.5);
			add('throttle', rightTrigger > .05);
			add('reverse', leftTrigger > .05);
			add('brake', pressed('B'));
			add('jump', pressed('Y') || pressed('A'));
			add('exitVehicle', pressed('RB'));
			add('seat_switch', pressed('LS'));
			add('resetFlip', pressed('View'));
			add('view', pressed('RS'));
		}
		else if (receiver.entityType === EntityType.Airplane)
		{
			add('rollLeft', left); add('rollRight', right); add('pitchDown', up); add('pitchUp', down);   // stick forward = nose down
			add('yawLeft', pressed('Down')); add('yawRight', pressed('Right'));
			add('throttle', rightTrigger > .05); add('brake', leftTrigger > .05 || pressed('B'));
			add('wheelBrake', pressed('LS'));
			add('exitVehicle', pressed('RB')); add('seat_switch', pressed('View'));
			add('view', pressed('RS'));
		}
		else if (receiver.entityType === EntityType.Helicopter)
		{
			add('rollLeft', left); add('rollRight', right); add('pitchDown', up); add('pitchUp', down);
			add('yawLeft', pressed('Down')); add('yawRight', pressed('Right'));
			add('ascend', rightTrigger > .05); add('descend', leftTrigger > .05 || pressed('A') || pressed('B'));
			add('exitVehicle', pressed('RB')); add('seat_switch', pressed('View'));
			add('view', pressed('RS'));
		}

		return wanted;
	}

	private syncHeldActions(wanted: ControllerAction[]): void
	{
		for (const active of this.heldActions.slice())
		{
			if (!this.containsAction(wanted, active)) this.releaseControllerAction(active);
		}
		const nextHeld: ControllerAction[] = [];
		for (const action of wanted)
		{
			if (this.containsAction(nextHeld, action)) continue;
			if (!this.containsAction(this.heldActions, action)) this.callTrigger(action.receiver, action.name, true);
			nextHeld.push(action);
		}
		this.heldActions = nextHeld;
	}

	private releaseControllerAction(action: ControllerAction): void
	{
		// If controller + keyboard share an action, releasing the controller won't clear the key.
		const binding = this.getBinding(action.receiver, action.name);
		const keyboardHeld = binding?.eventCodes?.some((code: string) => this.inputManager.isKeyboardPressed(code)) === true;
		if (keyboardHeld)
		{
			if (typeof binding.isPressed === 'boolean') binding.isPressed = true;
			return;
		}
		this.callTrigger(action.receiver, action.name, false);
	}

	private containsAction(list: ControllerAction[], target: ControllerAction): boolean
	{
		for (const action of list) if (action.receiver === target.receiver && action.name === target.name) return true;
		return false;
	}

	private callTrigger(receiver: any, name: string, pressed: boolean): void
	{
		if (receiver === undefined || receiver === null) return;
		if (typeof receiver.triggerAction === 'function') receiver.triggerAction(name, pressed);
		else
		{
			const binding = this.getBinding(receiver, name);
			if (binding !== undefined) binding.isPressed = pressed;
		}
	}

	private getBinding(receiver: any, name: string): KeyBinding | undefined
	{
		return receiver?.actions?.[name];
	}

	// ------------------------------------------------------------------
	// Menu navigation
	// ------------------------------------------------------------------

	private handleMenu(state: PadState, justPressed: (name: PadButton) => boolean): void
	{
		const menu = this.inputManager.world?.menuManager;
		if (menu === undefined || menu === null) return;
		const [stickX, stickY] = this.stick(state.axes.LX, state.axes.LY);
		const previousX = this.previousAxes.LX || 0;
		const previousY = this.previousAxes.LY || 0;
		const up = justPressed('Up') || (stickY < -.55 && previousY >= -.55);
		const down = justPressed('Down') || (stickY > .55 && previousY <= .55);
		const left = justPressed('Left') || (stickX < -.55 && previousX >= -.55);
		const right = justPressed('Right') || (stickX > .55 && previousX <= .55);

		if (menu.screen === 'controller')
		{
			// The test screen: face buttons and bumpers are being tested, not navigating.
			if (up) this.moveFocus(-1);
			if (down) this.moveFocus(1);
			if (justPressed('Menu')) this.activateFocused();
			if (justPressed('View')) this.menuBack();
			return;
		}

		if (justPressed('A')) this.activateFocused();
		if (justPressed('B')) this.menuBack();
		if (justPressed('Y')) menu.showSettings();
		if (justPressed('LB') || justPressed('Menu') || justPressed('Guide')) menu.hideMenu();
		if (justPressed('Share')) menu.toggleChat();
		if (justPressed('View')) menu.showMainMenu();
		if (up) this.moveFocus(-1);
		if (down) this.moveFocus(1);
		if (left) this.adjustFocusedOrMove(-1);
		if (right) this.adjustFocusedOrMove(1);
	}

	private activateFocused(): void
	{
		const active = document.activeElement as HTMLElement;
		const root = document.getElementById('menu-root');
		if (active === null || active === undefined || root === null || !root.contains(active)) { this.focusFirstMenuControl(); return; }
		const tag = active.tagName;
		const type = (active as HTMLInputElement).type || '';
		if (tag === 'INPUT' && type === 'range') return;
		if (typeof active.click === 'function') active.click();
	}

	private menuBack(): void
	{
		const menu = this.inputManager.world?.menuManager;
		if (menu === undefined || menu === null) return;
		const buttons = this.focusableControls().filter((el) => el.tagName === 'BUTTON');
		const back = buttons.find((el) => (el.textContent || '').trim().toLowerCase() === 'back');
		if (back !== undefined) { back.click(); return; }
		if (menu.screen !== 'main') menu.showMainMenu(); else menu.hideMenu();
	}

	private moveFocus(delta: number): void
	{
		const controls = this.focusableControls();
		if (controls.length === 0) return;
		const active = document.activeElement as HTMLElement;
		let index = controls.indexOf(active);
		if (index === -1) index = delta > 0 ? -1 : 0;
		const next = controls[(index + delta + controls.length) % controls.length];
		next.focus();
		if (typeof next.scrollIntoView === 'function') next.scrollIntoView({ block: 'nearest' });
	}

	private adjustFocusedOrMove(direction: number): void
	{
		const active = document.activeElement as HTMLInputElement;
		if (active === null || active === undefined) { this.moveFocus(direction); return; }
		if (active.tagName === 'INPUT' && active.type === 'range')
		{
			const min = Number(active.min) || 0; const max = Number(active.max) || 100; const step = Number(active.step) || 1;
			const current = Number(active.value) || 0;
			active.value = String(Math.max(min, Math.min(max, current + direction * step)));
			active.dispatchEvent(new Event('input', { bubbles: true })); return;
		}
		if (active.tagName === 'SELECT')
		{
			const select = active as unknown as HTMLSelectElement;
			select.selectedIndex = Math.max(0, Math.min(select.options.length - 1, select.selectedIndex + direction));
			select.dispatchEvent(new Event('change', { bubbles: true })); return;
		}
		this.moveFocus(direction);
	}

	private focusFirstMenuControl(): void
	{
		const controls = this.focusableControls();
		const primary = controls.find((el) => el.classList.contains('primary'));
		const button = controls.find((el) => el.tagName === 'BUTTON');
		(primary || button || controls[0])?.focus();
	}

	private focusableControls(): HTMLElement[]
	{
		const root = document.getElementById('menu-root'); if (root === null) return [];
		const selector = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';
		const controls = Array.prototype.slice.call(root.querySelectorAll(selector)) as HTMLElement[];
		return controls.filter((el) => !(el as HTMLButtonElement).disabled && el.offsetParent !== null && el.getAttribute('aria-hidden') !== 'true');
	}

	// ------------------------------------------------------------------
	// In-game setup
	// ------------------------------------------------------------------

	private snapshot(pad: Gamepad): Snapshot
	{
		return {
			buttons: (pad.buttons || []).map((_b, i) => rawButton(pad, i)),
			axes: (pad.axes || []).map((_a, i) => rawAxis(pad, i)),
		};
	}

	private updateSetup(pad: Gamepad): void
	{
		const step = SETUP_STEPS[this.setupStep];
		const now = this.snapshot(pad);

		// After a capture, wait for that input to be let go before the next prompt.
		if (this.setupWaitRelease !== null)
		{
			const capture = this.setupWaitRelease;
			let released = false;
			if (capture.axis !== undefined) released = Math.abs((now.axes[capture.axis.index] || 0) - capture.restValue) < 0.3;
			else if (capture.source.kind === 'button') released = (now.buttons[capture.source.index] || 0) < 0.3;
			else
			{
				const value = now.axes[capture.source.index] || 0;
				released = Math.abs(value - capture.restValue) < 0.3;
				// Triggers that read 0 until first touched settle at -1 once let go: rest is -1.
				if (!released && capture.source.kind === 'axis' && Math.abs(capture.restValue) < 0.3 && value < -0.85
					&& (step.control === 'LT' || step.control === 'RT'))
				{
					capture.source.rest = -1;
					released = true;
				}
			}
			if (released)
			{
				this.setupWaitRelease = null;
				this.advanceSetup();
			}
			return;
		}

		if (this.setupBaseline === null || this.setupBaseline.axes.length !== now.axes.length)
		{
			// Start from a released pad (e.g. A that opened this screen is still down).
			if (now.buttons.some((value) => value > 0.3)) return;
			this.setupBaseline = now;
			return;
		}

		const capture = this.detectChange(step.control, this.setupBaseline, now);
		if (capture === null) return;

		const clash = this.findClash(step.control, capture);
		if (clash !== null)
		{
			this.setupMessage = 'That input is already ' + clash + '. Press ' + step.control + ', or Skip.';
			this.setupWaitRelease = null;
			this.setupBaseline = null;
			this.emitSetup();
			return;
		}

		this.setupCaptured[step.control] = capture;
		this.setupMessage = step.control + ' set.';
		this.setupWaitRelease = capture;
		this.emitSetup();
	}

	private detectChange(control: SetupControl, base: Snapshot, now: Snapshot): Capture | null
	{
		const isStick = control === 'LX' || control === 'LY' || control === 'RX' || control === 'RY';
		const isTrigger = control === 'LT' || control === 'RT';
		const isDpad = control === 'Up' || control === 'Down' || control === 'Left' || control === 'Right';

		let button = -1;
		for (let i = 0; i < now.buttons.length; i++)
		{
			if ((now.buttons[i] || 0) > 0.5 && (base.buttons[i] || 0) < 0.3) { button = i; break; }
		}
		let axis = -1, bestDelta = 0.6;
		for (let i = 0; i < now.axes.length; i++)
		{
			const delta = Math.abs((now.axes[i] || 0) - (base.axes[i] || 0));
			if (delta > bestDelta) { bestDelta = delta; axis = i; }
		}

		if (isStick)
		{
			if (axis === -1) return null;
			const rest = base.axes[axis] || 0;
			if (isHatLike(rest, now.axes[axis])) return null;                 // that's the D-pad, not a stick
			return { axis: { index: axis, invert: (now.axes[axis] - rest) < 0 }, restValue: rest };
		}

		// A trigger that is also a digital button clicks before its axis has moved far: give the
		// analog axis a moment so throttle / brake stay proportional.
		if (isTrigger && button !== -1 && axis === -1)
		{
			for (let i = 0; i < now.axes.length; i++)
			{
				if (Math.abs((now.axes[i] || 0) - (base.axes[i] || 0)) > 0.2 && !isHatLike(base.axes[i] || 0, now.axes[i] || 0)) return null;
			}
		}

		// Triggers prefer an analog axis; everything else prefers a real button.
		const useAxis = axis !== -1 && (button === -1 || isTrigger);
		if (useAxis)
		{
			const rest = base.axes[axis] || 0;
			const value = now.axes[axis];
			if (isDpad || !isTrigger)
			{
				if (isHatLike(rest, value)) return { source: { kind: 'hat', index: axis, value }, restValue: rest };
			}
			const full = value > rest ? 1 : -1;
			return { source: { kind: 'axis', index: axis, rest: isTrigger ? rest : 0, full }, restValue: rest };
		}
		if (button !== -1) return { source: { kind: 'button', index: button }, restValue: 0 };
		return null;
	}

	private findClash(control: SetupControl, capture: Capture): string | null
	{
		for (const name of Object.keys(this.setupCaptured))
		{
			if (name === control) continue;
			const other = this.setupCaptured[name];
			if (capture.axis !== undefined && other.axis !== undefined && other.axis.index === capture.axis.index) return 'the ' + name + ' stick axis';
			if (capture.source !== undefined && other.source !== undefined && sameSource(capture.source, other.source)) return name;
		}
		return null;
	}

	private advanceSetup(): void
	{
		this.setupBaseline = null;
		this.setupStep++;
		if (this.setupStep >= SETUP_STEPS.length) { this.finishSetup(); return; }
		this.emitSetup();
	}

	private finishSetup(): void
	{
		const pad = this.activePad();
		this.setupStep = -1;
		this.setupWaitRelease = null;
		this.previous = {};
		if (pad === null) { this.setupMessage = 'The controller disconnected. Nothing was saved.'; this.emitSetup(); return; }

		const layout = automaticLayout(pad);
		layout.name = 'Custom (recorded in Settings)';
		layout.custom = true;
		let count = 0;
		for (const control of Object.keys(this.setupCaptured))
		{
			const capture = this.setupCaptured[control];
			if (capture.axis !== undefined) layout.axes[control] = capture.axis;
			else if (capture.source !== undefined) layout.buttons[control] = capture.source;
			count++;
		}
		if (count > 0) saveCustomLayout(pad, layout);
		this.layout = count > 0 ? layout : automaticLayout(pad);
		this.armedAxes = {};
		this.setupDone = count > 0;
		this.setupMessage = count > 0 ? 'Saved ' + count + ' controls for this controller. Try it out below.' : 'Nothing was recorded, so the automatic layout stays.';
		this.emitSetup();
	}

	private emitSetup(): void
	{
		for (const callback of this.onSetupChanged) { try { callback(); } catch (e) { console.error(e); } }
	}

	// ------------------------------------------------------------------
	// Misc
	// ------------------------------------------------------------------

	private remember(state: PadState): void
	{
		for (const name of PAD_BUTTONS) this.previous[name] = state.buttons[name] > 0.5;
		const [lx, ly] = this.stick(state.axes.LX, state.axes.LY);
		this.previousAxes.LX = lx; this.previousAxes.LY = ly;
	}

	/** Radial deadzone + response curve; returns the processed (x, y). */
	private stick(x: number, y: number): [number, number]
	{
		const deadzone = this.deadzone();
		const magnitude = Math.sqrt(x * x + y * y);
		if (!isFinite(magnitude) || magnitude <= deadzone) return [0, 0];
		const scaled = Math.min(1, (magnitude - deadzone) / (1 - deadzone));
		const curved = Math.pow(scaled, 1.25);
		return [x / magnitude * curved, y / magnitude * curved];
	}

	private announceLayout(pad: Gamepad): void
	{
		if (this.announcedLayout[pad.id]) return;
		this.announcedLayout[pad.id] = true;
		if (pad.mapping === 'standard' || this.layout.custom) return;
		this.announce(this.shortName(pad) + ' isn\'t a standard-mapped controller. If any button is wrong, open Settings → Controller setup.');
	}

	private shortName(pad: Gamepad): string
	{
		const id = (pad.id || 'Controller').replace(/\s*\(.*$/, '').trim();
		return id.length > 0 ? id : 'Controller';
	}

	private startVoice(): void
	{
		const voice = this.inputManager.world?.networkManager?.voice; if (voice === undefined || voice === null) return;
		this.voiceActive = true; voice.startTalking();
	}

	private releaseVoice(): void
	{
		if (!this.voiceActive) return; this.voiceActive = false;
		const voice = this.inputManager.world?.networkManager?.voice;
		if (voice !== undefined && voice !== null) voice.stopTalking();
	}

	private clearPad(): void { this.releaseHeldActions(); this.releaseVoice(); this.clearPadState(); }

	private clearPadState(): void
	{
		this.previous = {}; this.previousAxes = {}; this.activePadIndex = -1; this.activePadId = ''; this.armedAxes = {};
	}

	private announce(message: string): void { this.inputManager.world?.console?.addMessage(message); }

	private deadzone(): number
	{
		const value = Number(this.inputManager.world?.params?.Controller_Deadzone);
		return isFinite(value) ? Math.max(0, Math.min(.45, value)) : .15;
	}

	private controllerSensitivity(): number
	{
		const value = Number(this.inputManager.world?.params?.Controller_Sensitivity);
		return isFinite(value) && value > 0 ? Math.max(.1, Math.min(3, value)) : 1;
	}

	private cameraSensitivity(): number
	{
		const value = Number(this.inputManager.world?.params?.Controller_Camera_Sensitivity);
		return isFinite(value) && value > 0 ? Math.max(.1, Math.min(8, value)) : 6;
	}
}

function clamp(value: number, min: number, max: number): number
{
	return Math.max(min, Math.min(max, isFinite(value) ? value : 0));
}
