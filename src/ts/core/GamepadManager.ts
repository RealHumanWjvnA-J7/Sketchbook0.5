import { InputManager } from './InputManager';
import { KeyBinding } from './KeyBinding';
import { EntityType } from '../enums/EntityType';

interface ControllerAction
{
	receiver: any;
	name: string;
}

const BUTTON_A = 0;
const BUTTON_B = 1;
const BUTTON_X = 2;
const BUTTON_Y = 3;
const BUTTON_LB = 4;
const BUTTON_RB = 5;
const BUTTON_LT = 6;
const BUTTON_RT = 7;
const BUTTON_VIEW = 8;		// Xbox 360 Back / Xbox One + Series View
const BUTTON_MENU = 9;		// Xbox 360 Start / Xbox One + Series Menu
const BUTTON_LEFT_STICK = 10;
const BUTTON_RIGHT_STICK = 11;
const BUTTON_DPAD_UP = 12;
const BUTTON_DPAD_DOWN = 13;
const BUTTON_DPAD_LEFT = 14;
const BUTTON_DPAD_RIGHT = 15;
const BUTTON_GUIDE = 16;
const BUTTON_SHARE = 17;	// Xbox Series X/S Share when exposed by the browser

const AXIS_LEFT_X = 0;
const AXIS_LEFT_Y = 1;
const AXIS_RIGHT_X = 2;
const AXIS_RIGHT_Y = 3;

const XBOX_ID = /xbox|x-box|xinput|microsoft|xbox 360|xbox one|xbox series|series [xs]|x\/s/i;
const GAMESIR_K1_FLUX_ID = /GameSir-K1 FLUX/i;

function isGameSirK1Flux(pad: Gamepad): boolean
{
	return pad.mapping !== 'standard' && GAMESIR_K1_FLUX_ID.test(pad.id || '');
}

/** Normalize this GameSir pad's shifted bumper/trigger layout to standard XInput. */
function normalizedButtons(pad: Gamepad): boolean[]
{
	const source: boolean[] = []; const output: boolean[] = [];
	const count = Math.max(16, (pad.buttons || []).length);
	for (let i = 0; i < count; i++) source[i] = sourceButton(pad, i);
	for (let i = 0; i < count; i++) output[i] = source[i];
	if (!isGameSirK1Flux(pad)) return output;

	output[4] = source[4] || source[6];	// LB actual 6; preserve source 4
	output[5] = source[5] || source[7];	// RB actual 7; preserve source 5
	output[6] = source[8];	// LT actual 8
	output[7] = source[9];	// RT actual 9; critical: not Menu
	output[8] = false;	// actual 8 is LT, not View
	output[9] = false;	// actual 9 is RT, not Menu; actual RT was moved to 7
	return output;
}

function sourceButton(pad: Gamepad, index: number): boolean
{
	const button = pad.buttons?.[index]; if (button === undefined || button === null) return false;
	return button.pressed === true || (Number(button.value) || 0) > .5;
}

/** Xbox Series X/S, Xbox One, Xbox 360 + standard XInput controller support. */
export class GamepadManager
{
	public inputManager: InputManager;

	private previousButtons: boolean[] = [];
	private previousAxes: number[] = [];
	private heldActions: ControllerAction[] = [];
	private activePadIndex: number = -1;
	private activePadId: string = '';
	private voiceActive: boolean = false;
	private mouseEvent: MouseEvent;

	constructor(inputManager: InputManager)
	{
		this.inputManager = inputManager;
		this.mouseEvent = { preventDefault: () => { /* no-op */ } } as MouseEvent;

		if (typeof window !== 'undefined')
		{
			window.addEventListener('gamepadconnected', (event: any) =>
			{
				const gamepad = event.gamepad as Gamepad;
				console.info('Controller connected: ' + (gamepad.id || 'Xbox controller'));
				this.announce('Controller connected. Xbox + keyboard / mouse both work.');
			});
			window.addEventListener('gamepaddisconnected', (event: any) =>
			{
				const gamepad = event.gamepad as Gamepad;
				console.info('Controller disconnected: ' + (gamepad.id || 'Xbox controller'));
				if (gamepad.index === this.activePadIndex) this.clearPad();
				this.announce('Controller disconnected. Keyboard / mouse remain active.');
			});
		}
	}

	public update(timeStep: number): void
	{
		const params = this.inputManager.world?.params || {};
		if (params.Controller_Enabled === false)
		{
			this.releaseHeldActions();
			this.releaseVoice();
			this.previousButtons = [];
			this.previousAxes = [];
			return;
		}

		const found = this.findGamepad();
		if (found === null)
		{
			if (this.activePadIndex !== -1 || this.heldActions.length > 0) this.releaseHeldActions();
			this.releaseVoice();
			this.clearPadState();
			return;
		}

		const pad = found.gamepad;
		if (pad.index !== this.activePadIndex || pad.id !== this.activePadId)
		{
			this.releaseHeldActions();
			this.releaseVoice();
			this.previousButtons = [];
			this.previousAxes = [];
			this.activePadIndex = pad.index;
			this.activePadId = pad.id || '';
			this.announce((found.xbox ? 'Xbox' : 'Game') + ' controller ready.');
		}

		const buttons: boolean[] = normalizedButtons(pad);
		const axes = ((pad.axes || []).slice());
		const currentAxes: number[] = [];
		for (let i = 0; i < Math.max(4, axes.length); i++) currentAxes[i] = this.axis(pad, i);
		const justPressed = (index: number): boolean => buttons[index] === true && this.previousButtons[index] !== true;
		const justReleased = (index: number): boolean => buttons[index] !== true && this.previousButtons[index] === true;
		void justReleased;

		if (this.inputManager.world?.menuManager?.visible === true)
		{
			this.releaseHeldActions();
			this.handleMenu(pad, buttons, justPressed);
			this.previousButtons = buttons;
			this.previousAxes = currentAxes;
			return;
		}

		this.syncHeldActions(this.mapGameplay(pad, buttons));

		if (justPressed(BUTTON_DPAD_UP))
		{
			if (this.inputManager.world?.carSpawner !== undefined) this.inputManager.world.carSpawner.toggle();
		}
		if (justPressed(BUTTON_DPAD_LEFT)) this.inputManager.world?.menuManager?.toggleChat();
		if (justPressed(BUTTON_LB)) this.inputManager.world?.menuManager?.toggleMenu();
		if (justPressed(BUTTON_MENU) || justPressed(BUTTON_GUIDE)) this.inputManager.world?.menuManager?.showMainMenu();
		if (justPressed(BUTTON_X)) this.startVoice();
		if (justReleased(BUTTON_X)) this.releaseVoice();

		const receiver = this.inputManager.inputReceiver;
		if (receiver !== undefined && receiver !== null)
		{
			const deadzone = this.deadzone();
			const rightX = applyDeadzone(this.axis(pad, AXIS_RIGHT_X), deadzone);
			const rightY = applyDeadzone(this.axis(pad, AXIS_RIGHT_Y), deadzone);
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

		this.previousButtons = buttons;
		this.previousAxes = currentAxes;
	}

	public isButtonPressed(gamepad: Gamepad, index: number): boolean { return sourceButton(gamepad, index); }

	public isXboxGamepad(gamepad: Gamepad): boolean
	{
		return XBOX_ID.test(gamepad.id || '');
	}

	public getConnectedGamepads(): string[]
	{
		if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
		let pads: (Gamepad | null)[];
		try { pads = navigator.getGamepads() || []; } catch (e) { return []; }
		const result: string[] = [];
		for (const pad of pads)
		{
			if (pad !== null && pad !== undefined && pad.connected !== false) result.push(pad.id || 'Xbox controller');
		}
		return result;
	}

	public releaseHeldActions(): void
	{
		this.syncHeldActions([]);
		const receiver = this.inputManager.inputReceiver as any;
		if (receiver !== undefined && receiver !== null) receiver.controllerSteering = 0;
	}

	public releaseControllerActions(): void { this.releaseHeldActions(); }

	public isControllerPressingCode(code: string, receiver: any): boolean
	{
		for (const held of this.heldActions)
		{
			if (held.receiver !== receiver) continue;
			const binding = this.getBinding(receiver, held.name);
			if (binding?.eventCodes?.indexOf(code) !== -1) return true;
		}
		return false;
	}

	private findGamepad(): { gamepad: Gamepad; xbox: boolean } | null
	{
		if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
		let pads: (Gamepad | null)[];
		try { pads = navigator.getGamepads() || []; } catch (e) { return null; }

		let standardFallback: { gamepad: Gamepad; xbox: boolean } | null = null;
		for (const pad of pads)
		{
			if (pad === null || pad === undefined || pad.connected === false) continue;
			if (this.isXboxGamepad(pad)) return { gamepad: pad, xbox: true };
			if (standardFallback === null && (pad.mapping === 'standard' || (pad.axes || []).length >= 4))
			{
				standardFallback = { gamepad: pad, xbox: false };
			}
		}
		return standardFallback;
	}

	private mapGameplay(pad: Gamepad, buttons: boolean[]): ControllerAction[]
	{
		const receiver = this.inputManager.inputReceiver as any;
		if (receiver === undefined || receiver === null) return [];
		const wanted: ControllerAction[] = [];
		const add = (name: string, pressed: boolean, target: any = receiver) =>
		{
			if (!pressed || target === undefined || target === null || target.actions?.[name] === undefined) return;
			if (!this.containsAction(wanted, { receiver: target, name: name })) wanted.push({ receiver: target, name: name });
		};

		const inVehicle = receiver.actions?.exitVehicle !== undefined;
		const deadzone = this.deadzone();
		const leftX = applyDeadzone(this.axis(pad, AXIS_LEFT_X), deadzone);
		const leftY = applyDeadzone(this.axis(pad, AXIS_LEFT_Y), deadzone);
		const left = leftX < -.05;	// D-pad left is reserved for chat
		const right = leftX > .05 || buttons[BUTTON_DPAD_RIGHT] === true;
		const up = leftY < -.05;	// D-pad up is reserved for spawner
		const down = leftY > .05 || buttons[BUTTON_DPAD_DOWN] === true;
		const leftTrigger = this.trigger(pad, BUTTON_LT, 4);
		const rightTrigger = this.trigger(pad, BUTTON_RT, 5);

		if (!inVehicle)
		{
			if (receiver.characterCapsule !== undefined)
			{
				add('left', left); add('right', right); add('up', up); add('down', down);
				add('run', buttons[BUTTON_LEFT_STICK] === true); // RB enters; LB opens menu
				add('jump', buttons[BUTTON_A] === true || buttons[BUTTON_Y] === true);	// jump = Y; A retained as alias
				add('enter', buttons[BUTTON_RB] === true);
				add('enter_passenger', buttons[BUTTON_B] === true);
			}
			else if (receiver.actions?.forward !== undefined)
			{
				// Free camera: left stick moves, D-pad right/down moves vertical, LS sprints.
				// LB opens menu, RB enters vehicles, D-pad up spawns, D-pad left chats.
				add('left', left); add('right', right); add('forward', up); add('back', down);
				add('up', buttons[BUTTON_DPAD_RIGHT] === true); add('down', buttons[BUTTON_DPAD_DOWN] === true);
				add('fast', buttons[BUTTON_LEFT_STICK] === true);
			}
		}
		else if (receiver.entityType === EntityType.Car)
		{
			// Left stick X supplies analog steering; keyboard steering remains ORed in Car.
			// Reserved D-pad up/left + menu buttons stay global. Right + down remain secondary D-pad movement.
			receiver.controllerSteering = clamp(leftX * this.controllerSensitivity(), -1.5, 1.5);
			add('throttle', rightTrigger > .05);	// RT accelerate
			add('reverse', leftTrigger > .05);	// LT brake/reverse
			add('brake', leftTrigger > .05 || buttons[BUTTON_B] === true); // LT + B brake
			add('jump', buttons[BUTTON_Y] === true);	// jump = Y; A also works on foot
			add('exitVehicle', buttons[BUTTON_RB] === true);	// RB enter/exit
			add('seat_switch', buttons[BUTTON_LEFT_STICK] === true);
			add('resetFlip', buttons[BUTTON_VIEW] === true);	// Y moved jump; View reset
			add('view', buttons[BUTTON_RIGHT_STICK] === true);
		}
		else if (receiver.entityType === EntityType.Airplane)
		{
			add('rollLeft', left); add('rollRight', right); add('pitchDown', up); add('pitchUp', down);	// stick forward = nose down
			add('yawLeft', buttons[BUTTON_DPAD_DOWN] === true); add('yawRight', buttons[BUTTON_DPAD_RIGHT] === true);
			add('throttle', rightTrigger > .05); add('brake', leftTrigger > .05 || buttons[BUTTON_B] === true);
			add('wheelBrake', buttons[BUTTON_LEFT_STICK] === true);
			add('exitVehicle', buttons[BUTTON_RB] === true); add('seat_switch', buttons[BUTTON_VIEW] === true);
			add('view', buttons[BUTTON_RIGHT_STICK] === true);
		}
		else if (receiver.entityType === EntityType.Helicopter)
		{
			add('rollLeft', left); add('rollRight', right); add('pitchDown', up); add('pitchUp', down);
			add('yawLeft', buttons[BUTTON_DPAD_DOWN] === true); add('yawRight', buttons[BUTTON_DPAD_RIGHT] === true);
			add('ascend', rightTrigger > .05); add('descend', leftTrigger > .05 || buttons[BUTTON_A] === true || buttons[BUTTON_B] === true);
			add('exitVehicle', buttons[BUTTON_RB] === true); add('seat_switch', buttons[BUTTON_VIEW] === true);
			add('view', buttons[BUTTON_RIGHT_STICK] === true);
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
		// If controller + keyboard share an action, releasing controller won't clear keyboard.
		this.heldActions = nextHeld;
	}

	private releaseControllerAction(action: ControllerAction): void
	{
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

	private handleMenu(pad: Gamepad, buttons: boolean[], justPressed: (i: number) => boolean): void
	{
		void buttons;
		const menu = this.inputManager.world?.menuManager;
		if (menu === undefined || menu === null) return;
		const deadzone = this.deadzone();
		const stickX = applyDeadzone(this.axis(pad, AXIS_LEFT_X), deadzone);
		const stickY = applyDeadzone(this.axis(pad, AXIS_LEFT_Y), deadzone);
		const previousX = this.previousAxes[AXIS_LEFT_X] || 0;
		const previousY = this.previousAxes[AXIS_LEFT_Y] || 0;
		const up = justPressed(BUTTON_DPAD_UP) || (stickY < -.55 && previousY >= -.55);
		const down = justPressed(BUTTON_DPAD_DOWN) || (stickY > .55 && previousY <= .55);
		const left = stickX < -.55 && previousX >= -.55;
		const right = justPressed(BUTTON_DPAD_RIGHT) || (stickX > .55 && previousX <= .55);

		if (justPressed(BUTTON_A)) this.activateFocused();
		if (justPressed(BUTTON_B)) this.menuBack();
		if (justPressed(BUTTON_Y)) menu.showSettings();
		if (justPressed(BUTTON_LB)) menu.hideMenu();
		if (justPressed(BUTTON_MENU) || justPressed(BUTTON_GUIDE)) menu.hideMenu();
		if (justPressed(BUTTON_DPAD_LEFT) || justPressed(BUTTON_SHARE)) menu.toggleChat();
		if (justPressed(BUTTON_VIEW)) menu.showMainMenu();
		if (up) this.moveFocus(-1); if (down) this.moveFocus(1);
		if (left) this.menuLeft(); if (right) this.menuRight();
	}

	private activateFocused(): void
	{
		const active = document.activeElement as HTMLElement;
		if (active === null || active === undefined) { this.focusFirstMenuControl(); return; }
		const tag = active.tagName;
		const type = (active as HTMLInputElement).type || '';
		if (tag === 'INPUT' && (type === 'checkbox' || type === 'radio')) { (active as HTMLInputElement).click(); return; }
		if (tag === 'INPUT' && type === 'range') return;
		if (tag === 'BUTTON' || tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'A' || tag === 'LABEL')
		{
			if (typeof active.click === 'function') active.click();
			return;
		}
		this.focusFirstMenuControl();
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
		controls[(index + delta + controls.length) % controls.length].focus();
	}

	private menuLeft(): void { this.adjustFocusedOrMove(-1); }
	private menuRight(): void { this.adjustFocusedOrMove(1); }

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
		return controls.filter((el) => !(el as HTMLButtonElement).disabled && el.style.display !== 'none' && el.getAttribute('aria-hidden') !== 'true');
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
		this.previousButtons = []; this.previousAxes = []; this.activePadIndex = -1; this.activePadId = '';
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

	private axis(pad: Gamepad, index: number): number
	{
		const value = Number((pad.axes || [])[index]) || 0;
		return Math.max(-1, Math.min(1, value));
	}

	private trigger(pad: Gamepad, buttonIndex: number, fallbackAxis: number): number
	{
		const button = pad.buttons?.[buttonIndex]; let value = Number(button?.value) || (button?.pressed === true ? 1 : 0);
		if (isGameSirK1Flux(pad) && (buttonIndex === BUTTON_LT || buttonIndex === BUTTON_RT))
		{
			const actualIndex = buttonIndex === BUTTON_LT ? 8 : 9;
			const actualButton = pad.buttons?.[actualIndex]; const actualValue = Number(actualButton?.value) || (actualButton?.pressed === true ? 1 : 0);
			return Math.max(0, Math.min(1, actualValue));
		}
		if (value <= 0 && pad.mapping !== 'standard')
		{
			const axisValue = Number((pad.axes || [])[fallbackAxis]);
			if (isFinite(axisValue)) value = Math.max(0, Math.min(1, (axisValue + 1) / 2));
		}
		return Math.max(0, Math.min(1, value));
	}
}

function clamp(value: number, min: number, max: number): number
{
	return Math.max(min, Math.min(max, isFinite(value) ? value : 0));
}

function applyDeadzone(value: number, deadzone: number): number
{
	const magnitude = Math.abs(value); if (magnitude < deadzone) return 0;
	const scaled = (magnitude - deadzone) / (1 - deadzone);
	const curved = Math.pow(Math.max(0, Math.min(1, scaled)), 1.25);
	return (value < 0 ? -1 : 1) * curved;
}
