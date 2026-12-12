import { World } from '../world/World';
import { IInputReceiver } from '../interfaces/IInputReceiver';
import { EntityType } from '../enums/EntityType';
import { IUpdatable } from '../interfaces/IUpdatable';
import { GamepadManager } from './GamepadManager';

export class InputManager implements IUpdatable
{
	public updateOrder: number = 3;

	public world: World;
	public domElement: any;
	public pointerLock: any;
	public isLocked: boolean;
	public inputReceiver: IInputReceiver;

	public boundOnMouseDown: (evt: any) => void;
	public boundOnMouseMove: (evt: any) => void;
	public boundOnMouseUp: (evt: any) => void;
	public boundOnPointerlockChange: (evt: any) => void;
	public boundOnPointerlockError: (evt: any) => void;
	public boundOnKeyDown: (evt: any) => void;
	public boundOnKeyUp: (evt: any) => void;
	public gamepadManager: GamepadManager;

	private keyboardPressedCodes: { [code: string]: boolean } = {};
	
	constructor(world: World, domElement: HTMLElement)
	{
		this.world = world;
		this.pointerLock = world.params.Pointer_Lock;
		this.domElement = domElement || document.body;
		this.isLocked = false;
		
		// Bindings for later event use
		// Mouse
		this.boundOnMouseDown = (evt) => this.onMouseDown(evt);
		this.boundOnMouseMove = (evt) => this.onMouseMove(evt);
		this.boundOnMouseUp = (evt) => this.onMouseUp(evt);

		// Pointer lock
		this.boundOnPointerlockChange = (evt) => this.onPointerlockChange(evt);
		this.boundOnPointerlockError = (evt) => this.onPointerlockError(evt);

		// Keys
		this.boundOnKeyDown = (evt) => this.onKeyDown(evt);
		this.boundOnKeyUp = (evt) => this.onKeyUp(evt);

		// Init event listeners
		// Mouse
		this.domElement.addEventListener('mousedown', this.boundOnMouseDown, false);
		document.addEventListener('pointerlockchange', this.boundOnPointerlockChange, false);
		document.addEventListener('pointerlockerror', this.boundOnPointerlockError, false);
		
		// Keys
		document.addEventListener('keydown', this.boundOnKeyDown, false);
		document.addEventListener('keyup', this.boundOnKeyUp, false);

		// Xbox Series X/S, Xbox One, Xbox 360 + standard XInput controllers.
		this.gamepadManager = new GamepadManager(this);

		world.registerUpdatable(this);
	}

	public update(timestep: number, unscaledTimeStep: number): void
	{
		if (this.inputReceiver === undefined && this.world !== undefined && this.world.cameraOperator !== undefined)
		{
			this.setInputReceiver(this.world.cameraOperator);
		}

		this.gamepadManager?.update(unscaledTimeStep);
		this.inputReceiver?.inputReceiverUpdate(unscaledTimeStep);
	}

	public setInputReceiver(receiver: IInputReceiver): void
	{
		this.inputReceiver = receiver;
		this.inputReceiver.inputReceiverInit();
	}

	public setPointerLock(enabled: boolean): void
	{
		this.pointerLock = enabled;
	}

	public onPointerlockChange(event: MouseEvent): void
	{
		if (document.pointerLockElement === this.domElement)
		{
			this.domElement.addEventListener('mousemove', this.boundOnMouseMove, false);
			this.domElement.addEventListener('mouseup', this.boundOnMouseUp, false);
			this.isLocked = true;
		}
		else
		{
			this.domElement.removeEventListener('mousemove', this.boundOnMouseMove, false);
			this.domElement.removeEventListener('mouseup', this.boundOnMouseUp, false);
			this.isLocked = false;
		}
	}

	public onPointerlockError(event: MouseEvent): void
	{
		console.error('PointerLockControls: Unable to use Pointer Lock API');
	}

	public onMouseDown(event: MouseEvent): void
	{
		if (this.isUiInputBlocked(event)) return;

		if (this.pointerLock)
		{
			this.domElement.requestPointerLock();
		}
		else
		{
			this.domElement.addEventListener('mousemove', this.boundOnMouseMove, false);
			this.domElement.addEventListener('mouseup', this.boundOnMouseUp, false);
		}

		if (this.inputReceiver !== undefined)
		{
			this.inputReceiver.handleMouseButton(event, 'mouse' + event.button, true);
		}
	}

	public onMouseMove(event: MouseEvent): void
	{
		if (this.isUiInputBlocked(event)) return;

		if (this.inputReceiver !== undefined)
		{
			this.inputReceiver.handleMouseMove(event, event.movementX, event.movementY);
		}
	}

	public onMouseUp(event: MouseEvent): void
	{
		if (this.isUiInputBlocked(event)) return;

		if (!this.pointerLock)
		{
			this.domElement.removeEventListener('mousemove', this.boundOnMouseMove, false);
			this.domElement.removeEventListener('mouseup', this.boundOnMouseUp, false);
		}

		if (this.inputReceiver !== undefined)
		{
			this.inputReceiver.handleMouseButton(event, 'mouse' + event.button, false);
		}
	}

	public onKeyDown(event: KeyboardEvent): void
	{
		if (event.code !== undefined) this.keyboardPressedCodes[event.code] = true;
		if (this.isUiInputBlocked(event)) return;

		if (this.inputReceiver !== undefined)
		{
			this.inputReceiver.handleKeyboardEvent(event, event.code, true);
		}
	}

	public onKeyUp(event: KeyboardEvent): void
	{
		if (event.code !== undefined) delete this.keyboardPressedCodes[event.code];
		if (this.isUiInputBlocked(event)) return;

		if (this.inputReceiver !== undefined)
		{
			// Controller + keyboard share KeyBinding; releasing keyboard must not
			// clear an action still held on the gamepad.
			if (this.gamepadManager?.isControllerPressingCode(event.code, this.inputReceiver)) return;
			this.inputReceiver.handleKeyboardEvent(event, event.code, false);
		}
	}

	public isKeyboardPressed(code: string): boolean
	{
		return this.keyboardPressedCodes[code] === true;
	}

	/**
	 * True when the world should ignore this event: main menu is open,
	 * or the event came from a text field / UI control.
	 */
	public isUiInputBlocked(event: Event): boolean
	{
		if (this.world !== undefined && this.world.menuManager !== undefined && this.world.menuManager.visible) return true;

		const target = event.target as HTMLElement;
		if (target === null || target === undefined) return false;

		const tagName = target.tagName;
		if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT' || target.isContentEditable === true) return true;

		const menuRoot = document.getElementById('menu-root');
		if (menuRoot !== null && menuRoot.contains(target)) return true;

		const chatPanel = document.getElementById('chat-panel');
		if (chatPanel !== null && chatPanel.contains(target)) return true;

		const gui = document.getElementById('dat-gui-container');
		if (gui !== null && gui.contains(target)) return true;

		return false;
	}

	/** Clear held keys when the menu opens; prevents stuck movement/sprint. */
	public resetReceiverControls(): void
	{
		const receiver = this.inputReceiver as any;
		if (receiver === undefined || receiver === null) return;

		if (typeof receiver.resetControls === 'function')
		{
			receiver.resetControls();
		}
		else if (receiver.actions !== undefined)
		{
			for (const action in receiver.actions)
			{
				if (receiver.actions.hasOwnProperty(action))
				{
					receiver.actions[action].isPressed = false;
					receiver.actions[action].justPressed = false;
					receiver.actions[action].justReleased = false;
				}
			}
		}

		this.keyboardPressedCodes = {};
		this.gamepadManager?.releaseHeldActions();
	}
}