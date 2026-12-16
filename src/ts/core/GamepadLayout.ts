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

export type PadButton =
	'A' | 'B' | 'X' | 'Y' | 'LB' | 'RB' | 'LT' | 'RT' | 'View' | 'Menu' | 'LS' | 'RS' |
	'Up' | 'Down' | 'Left' | 'Right' | 'Guide' | 'Share';
export type PadAxis = 'LX' | 'LY' | 'RX' | 'RY';

export const PAD_BUTTONS: PadButton[] = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', 'Up', 'Down', 'Left', 'Right', 'Guide', 'Share'];
export const PAD_AXES: PadAxis[] = ['LX', 'LY', 'RX', 'RY'];

/** Where a button-like control reads from. Values are 0..1. */
export type InputSource =
	| { kind: 'button'; index: number }
	/** Analog axis used as a button / trigger: 0 at `rest`, 1 at `full`. */
	| { kind: 'axis'; index: number; rest: number; full: number }
	/** D-pad "hat" axis: one axis whose value encodes the direction. */
	| { kind: 'hat'; index: number; value: number };

export interface AxisSource
{
	index: number;
	invert: boolean;
}

export interface GamepadLayout
{
	/** Shown in Settings: "Standard", "GameSir / HID", "Custom (set up …)". */
	name: string;
	custom: boolean;
	buttons: { [name: string]: InputSource };
	axes: { [name: string]: AxisSource };
}

export interface PadState
{
	buttons: { [name: string]: number };
	axes: { [name: string]: number };
}

const STORAGE_KEY = 'sketchbook.gamepad.layouts';

// Windows / macOS Chrome report a HID hat switch as one axis: up = -1, then clockwise in
// steps of 2/7 (up-right, right, … up-left = 1), and a value above 1 when centred.
const HAT_STEP = 2 / 7;

export function storageKey(pad: Gamepad): string
{
	return (pad.id || 'gamepad') + '|' + (pad.mapping || 'none') + '|' + (pad.axes || []).length + '|' + (pad.buttons || []).length;
}

export function standardLayout(): GamepadLayout
{
	const b = (index: number): InputSource => ({ kind: 'button', index });
	return {
		name: 'Standard (Xbox / XInput)',
		custom: false,
		buttons: {
			A: b(0), B: b(1), X: b(2), Y: b(3), LB: b(4), RB: b(5), LT: b(6), RT: b(7),
			View: b(8), Menu: b(9), LS: b(10), RS: b(11), Up: b(12), Down: b(13), Left: b(14), Right: b(15),
			Guide: b(16), Share: b(17),
		},
		axes: { LX: { index: 0, invert: false }, LY: { index: 1, invert: false }, RX: { index: 2, invert: false }, RY: { index: 3, invert: false } },
	};
}

/** True where Chrome reads controllers through Linux evdev (axes are packed in ABS-code order). */
function evdevPlatform(): boolean
{
	if (typeof navigator === 'undefined') return false;
	const ua = navigator.userAgent || '';
	return (/Linux|CrOS/.test(ua)) && !/Android/.test(ua);
}

/**
 * Xbox-style pads in HID / Android / DirectInput mode (GameSir K1 FLUX, many 8BitDo / GameSir /
 * PowerA pads): buttons A B C X Y Z LB RB LT RT View Menu Guide LS RS.
 */
export function hidLayout(pad: Gamepad): GamepadLayout
{
	const b = (index: number): InputSource => ({ kind: 'button', index });
	const axisCount = (pad.axes || []).length;
	const evdev = evdevPlatform();

	// Right stick: HID Z / Rz. Windows + macOS Chrome index axes by HID usage (10 slots, Z = 2,
	// Rz = 5, hat = 9); Linux / ChromeOS evdev packs the axes that exist (Z = 2, Rz = 3, hat last).
	const usageIndexed = axisCount >= 10 || (!evdev && axisCount >= 6);
	const rightY = usageIndexed ? 5 : 3;

	const buttons: { [name: string]: InputSource } = {
		A: b(0), B: b(1), X: b(3), Y: b(4), LB: b(6), RB: b(7), LT: b(8), RT: b(9),
		View: b(10), Menu: b(11), Guide: b(12), LS: b(13), RS: b(14),
	};

	if (axisCount >= 10)
	{
		buttons.Up = { kind: 'hat', index: 9, value: -1 };
		buttons.Right = { kind: 'hat', index: 9, value: -1 + 2 * HAT_STEP };
		buttons.Down = { kind: 'hat', index: 9, value: -1 + 4 * HAT_STEP };
		buttons.Left = { kind: 'hat', index: 9, value: -1 + 6 * HAT_STEP };
	}
	else if (axisCount >= 6 && !usageIndexed)
	{
		// evdev: ABS_HAT0X / ABS_HAT0Y are the last two axes, -1 / +1.
		const hx = axisCount - 2, hy = axisCount - 1;
		buttons.Left = { kind: 'axis', index: hx, rest: 0, full: -1 };
		buttons.Right = { kind: 'axis', index: hx, rest: 0, full: 1 };
		buttons.Up = { kind: 'axis', index: hy, rest: 0, full: -1 };
		buttons.Down = { kind: 'axis', index: hy, rest: 0, full: 1 };
	}
	else
	{
		buttons.Up = b(15); buttons.Down = b(16); buttons.Left = b(17); buttons.Right = b(18);
	}

	return {
		name: 'HID / Android-mode pad',
		custom: false,
		buttons,
		axes: { LX: { index: 0, invert: false }, LY: { index: 1, invert: false }, RX: { index: 2, invert: false }, RY: { index: rightY, invert: false } },
	};
}

export function automaticLayout(pad: Gamepad): GamepadLayout
{
	if (pad.mapping === 'standard') return standardLayout();
	// Non-standard pads with an Xbox-style button count are nearly always the HID layout.
	if ((pad.buttons || []).length >= 13) return hidLayout(pad);
	return standardLayout();
}

export function loadCustomLayout(pad: Gamepad): GamepadLayout | null
{
	const all = readStore();
	const layout = all[storageKey(pad)];
	if (layout === undefined || layout === null || typeof layout !== 'object' || layout.buttons === undefined || layout.axes === undefined) return null;
	return layout as GamepadLayout;
}

export function saveCustomLayout(pad: Gamepad, layout: GamepadLayout): void
{
	const all = readStore();
	all[storageKey(pad)] = layout;
	writeStore(all);
}

export function clearCustomLayout(pad: Gamepad): void
{
	const all = readStore();
	delete all[storageKey(pad)];
	writeStore(all);
}

export function layoutFor(pad: Gamepad): GamepadLayout
{
	return loadCustomLayout(pad) || automaticLayout(pad);
}

function readStore(): { [key: string]: any }
{
	try
	{
		const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
		const parsed = raw ? JSON.parse(raw) : {};
		return parsed !== null && typeof parsed === 'object' ? parsed : {};
	}
	catch (e) { return {}; }
}

function writeStore(all: { [key: string]: any }): void
{
	try { if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(all)); }
	catch (e) { /* storage full / disabled: the layout lasts for this session only */ }
}

export function rawButton(pad: Gamepad, index: number): number
{
	const button = (pad.buttons || [])[index];
	if (button === undefined || button === null) return 0;
	const value = Number(button.value);
	if (isFinite(value) && value > 0) return Math.min(1, value);
	return button.pressed === true ? 1 : 0;
}

export function rawAxis(pad: Gamepad, index: number): number
{
	const value = Number((pad.axes || [])[index]);
	return isFinite(value) ? value : 0;
}

/** Hat position 0..7 (up, up-right, … up-left) or -1 when centred / not a hat value. */
export function hatPosition(value: number): number
{
	if (!isFinite(value) || value < -1.05 || value > 1.05) return -1;
	return ((Math.round((value + 1) / HAT_STEP) % 8) + 8) % 8;
}

export function isHatLike(rest: number, value: number): boolean
{
	// A centred hat rests outside [-1, 1]; a pressed one sits on a 2/7 step that isn't ±1 for
	// diagonals / sides. Plain axes rest near 0 and go to ±1.
	return Math.abs(rest) > 1.05 || (Math.abs(value) > 0.05 && Math.abs(Math.abs(value) - 1) > 0.08);
}

export function sourceValue(pad: Gamepad, source: InputSource, armedAxes?: { [index: number]: boolean }): number
{
	if (source === undefined || source === null) return 0;
	if (source.kind === 'button') return rawButton(pad, source.index);
	const v = rawAxis(pad, source.index);
	if (source.kind === 'hat')
	{
		const want = hatPosition(source.value);
		const have = hatPosition(v);
		if (want === -1 || have === -1) return Math.abs(v - source.value) < 0.05 ? 1 : 0;
		const distance = Math.min((have - want + 8) % 8, (want - have + 8) % 8);
		return distance <= 1 ? 1 : 0;           // diagonals press both neighbours
	}
	// Triggers that rest at -1 read 0 in some browsers until first touched; don't treat that
	// as half-pressed before the axis has been seen at rest.
	if (Math.abs(source.rest) > 0.5 && armedAxes !== undefined)
	{
		if (Math.abs(v - source.rest) < 0.25) armedAxes[source.index] = true;
		if (armedAxes[source.index] !== true) return 0;
	}
	const span = source.full - source.rest;
	if (Math.abs(span) < 1e-3) return 0;
	return Math.max(0, Math.min(1, (v - source.rest) / span));
}

export function readPad(pad: Gamepad, layout: GamepadLayout, armedAxes?: { [index: number]: boolean }): PadState
{
	const state: PadState = { buttons: {}, axes: {} };
	for (const name of PAD_BUTTONS) state.buttons[name] = sourceValue(pad, layout.buttons[name], armedAxes);
	for (const name of PAD_AXES)
	{
		const source = layout.axes[name];
		if (source === undefined) { state.axes[name] = 0; continue; }
		const v = Math.max(-1, Math.min(1, rawAxis(pad, source.index)));
		state.axes[name] = source.invert ? -v : v;
	}
	return state;
}

export function sameSource(a: InputSource, b: InputSource): boolean
{
	if (a === undefined || b === undefined || a.kind !== b.kind || a.index !== b.index) return false;
	if (a.kind === 'hat' && b.kind === 'hat') return hatPosition(a.value) === hatPosition(b.value) && Math.abs(a.value - b.value) < 0.1;
	if (a.kind === 'axis' && b.kind === 'axis') return Math.sign(a.full - a.rest) === Math.sign(b.full - b.rest);
	return true;
}

export function describeSource(source: InputSource | AxisSource | undefined): string
{
	if (source === undefined || source === null) return '—';
	if ((source as any).kind === undefined) { const a = source as AxisSource; return 'axis ' + a.index + (a.invert ? ' (inverted)' : ''); }
	const s = source as InputSource;
	if (s.kind === 'button') return 'button ' + s.index;
	if (s.kind === 'hat') return 'hat ' + s.index + ' = ' + s.value.toFixed(2);
	return 'axis ' + s.index + (s.full > s.rest ? ' +' : ' −');
}
