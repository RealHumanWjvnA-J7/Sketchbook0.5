import { InputManager } from './InputManager';
import { PadState } from './GamepadLayout';
export interface ControllerSetupState {
    active: boolean;
    step: number;
    total: number;
    prompt: string;
    message: string;
    done: boolean;
}
export interface ControllerStatus {
    connected: boolean;
    id: string;
    mapping: string;
    layoutName: string;
    custom: boolean;
    state: PadState;
    rawButtons: number[];
    rawAxes: number[];
}
/**
 * Controller support for Xbox / XInput pads ("standard" mapping) and for pads the browser
 * doesn't recognise (GameSir K1 FLUX and other HID / Android-mode pads), which are read
 * through a GamepadLayout. Settings → Controller shows a live test and records a layout for
 * any pad by asking for each control in turn.
 */
export declare class GamepadManager {
    inputManager: InputManager;
    onSetupChanged: (() => void)[];
    private previous;
    private previousAxes;
    private heldActions;
    private activePadIndex;
    private activePadId;
    private layout;
    private armedAxes;
    private lastActivity;
    private lastRaw;
    private announcedLayout;
    private voiceActive;
    private mouseEvent;
    private status;
    private setupStep;
    private setupBaseline;
    private setupCaptured;
    private setupWaitRelease;
    private setupMessage;
    private setupDone;
    constructor(inputManager: InputManager);
    update(timeStep: number): void;
    getStatus(): ControllerStatus;
    getSetupState(): ControllerSetupState;
    startSetup(): boolean;
    skipSetupStep(): void;
    cancelSetup(message?: string): void;
    /** Forget the recorded layout for the active controller and use the automatic one. */
    resetLayout(): void;
    isButtonPressed(gamepad: Gamepad, index: number): boolean;
    isXboxGamepad(gamepad: Gamepad): boolean;
    getConnectedGamepads(): string[];
    releaseHeldActions(): void;
    releaseControllerActions(): void;
    isControllerPressingCode(code: string, receiver: any): boolean;
    private allPads;
    private activePad;
    /**
     * The controller last used wins, so a phantom device (receivers, virtual pads, a second
     * HID interface of the same pad) can't hold the slot while the real one is ignored.
     */
    private findGamepad;
    /**
     * Who gets controller actions. While driving, the input receiver stays the character and it
     * forwards keyboard input to `controlledObject`; controller actions must go to the vehicle
     * the same way, or throttle / steering never reach it.
     */
    private gameplayTarget;
    private mapGameplay;
    private syncHeldActions;
    private releaseControllerAction;
    private containsAction;
    private callTrigger;
    private getBinding;
    private handleMenu;
    private activateFocused;
    private menuBack;
    private moveFocus;
    private adjustFocusedOrMove;
    private focusFirstMenuControl;
    private focusableControls;
    private snapshot;
    private updateSetup;
    private detectChange;
    private findClash;
    private advanceSetup;
    private finishSetup;
    private emitSetup;
    private remember;
    /** Radial deadzone + response curve; returns the processed (x, y). */
    private stick;
    private announceLayout;
    private shortName;
    private startVoice;
    private releaseVoice;
    private clearPad;
    private clearPadState;
    private announce;
    private deadzone;
    private controllerSensitivity;
    private cameraSensitivity;
}
