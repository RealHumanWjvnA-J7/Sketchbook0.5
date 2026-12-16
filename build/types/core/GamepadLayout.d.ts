/**
 * Gamepad layouts: turn a browser Gamepad (any mapping) into named Xbox-style controls.
 *
 * Browsers give "standard" mapping only for controllers they recognise (Xbox/XInput pads in
 * Chrome, Edge, Firefox on Windows). Everything else, including Xbox-style pads in HID /
 * Android / DirectInput mode such as the GameSir K1 FLUX, arrives with mapping "" and raw HID
 * order: buttons shifted (LB = 6, RB = 7, triggers = 8 / 9), the right stick on a platform-
 * dependent axis, and the D-pad as a "hat" axis whose value encodes eight directions.
 *
 * A layout says where each named control comes from. Built-in layouts cover standard pads and
 * the common HID layout; a layout recorded with the in-game setup (Settings → Controller) is
 * stored per controller in localStorage and wins over both.
 */
export declare type PadButton = 'A' | 'B' | 'X' | 'Y' | 'LB' | 'RB' | 'LT' | 'RT' | 'View' | 'Menu' | 'LS' | 'RS' | 'Up' | 'Down' | 'Left' | 'Right' | 'Guide' | 'Share';
export declare type PadAxis = 'LX' | 'LY' | 'RX' | 'RY';
export declare const PAD_BUTTONS: PadButton[];
export declare const PAD_AXES: PadAxis[];
/** Where a button-like control reads from. Values are 0..1. */
export declare type InputSource = {
    kind: 'button';
    index: number;
}
/** Analog axis used as a button / trigger: 0 at `rest`, 1 at `full`. */
 | {
    kind: 'axis';
    index: number;
    rest: number;
    full: number;
}
/** D-pad "hat" axis: one axis whose value encodes the direction. */
 | {
    kind: 'hat';
    index: number;
    value: number;
};
export interface AxisSource {
    index: number;
    invert: boolean;
}
export interface GamepadLayout {
    /** Shown in Settings: "Standard", "GameSir / HID", "Custom (set up …)". */
    name: string;
    custom: boolean;
    buttons: {
        [name: string]: InputSource;
    };
    axes: {
        [name: string]: AxisSource;
    };
}
export interface PadState {
    buttons: {
        [name: string]: number;
    };
    axes: {
        [name: string]: number;
    };
}
export declare function storageKey(pad: Gamepad): string;
export declare function standardLayout(): GamepadLayout;
/**
 * Xbox-style pads in HID / Android / DirectInput mode (GameSir K1 FLUX, many 8BitDo / GameSir /
 * PowerA pads): buttons A B C X Y Z LB RB LT RT View Menu Guide LS RS.
 */
export declare function hidLayout(pad: Gamepad): GamepadLayout;
export declare function automaticLayout(pad: Gamepad): GamepadLayout;
export declare function loadCustomLayout(pad: Gamepad): GamepadLayout | null;
export declare function saveCustomLayout(pad: Gamepad, layout: GamepadLayout): void;
export declare function clearCustomLayout(pad: Gamepad): void;
export declare function layoutFor(pad: Gamepad): GamepadLayout;
export declare function rawButton(pad: Gamepad, index: number): number;
export declare function rawAxis(pad: Gamepad, index: number): number;
/** Hat position 0..7 (up, up-right, … up-left) or -1 when centred / not a hat value. */
export declare function hatPosition(value: number): number;
export declare function isHatLike(rest: number, value: number): boolean;
export declare function sourceValue(pad: Gamepad, source: InputSource, armedAxes?: {
    [index: number]: boolean;
}): number;
export declare function readPad(pad: Gamepad, layout: GamepadLayout, armedAxes?: {
    [index: number]: boolean;
}): PadState;
export declare function sameSource(a: InputSource, b: InputSource): boolean;
export declare function describeSource(source: InputSource | AxisSource | undefined): string;
