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
export interface GUIOption {
    label: string;
    value: any;
}
export declare type GUIChangeHandler = (value: any) => void;
export declare class GUIController {
    object: any;
    property: string;
    min: number;
    max: number;
    stepSize: number;
    listening: boolean;
    folder: GUIFolder;
    rowElement: HTMLElement;
    widget: HTMLElement;
    labelElement: HTMLLabelElement;
    options: GUIOption[];
    kind: 'boolean' | 'number' | 'numberRange' | 'string' | 'options' | 'function' | 'unknown';
    private changeHandlers;
    constructor(folder: GUIFolder, object: any, property: string, min?: number, max?: number, options?: GUIOption[]);
    /** Override the label shown for this control (dat.gui's `.name()`). */
    name(label: string): GUIController;
    onChange(handler: GUIChangeHandler): GUIController;
    step(value: number): GUIController;
    listen(): GUIController;
    syncFromObject(): void;
    private emitChange;
}
export declare class GUIFolder {
    name: string;
    controllers: GUIController[];
    folders: GUIFolder[];
    opened: boolean;
    root: SketchbookGUI;
    element: HTMLElement;
    bodyElement: HTMLElement;
    headerElement: HTMLButtonElement;
    constructor(root: SketchbookGUI, name: string, parentElement: HTMLElement);
    add(object: any, property: string, min?: number, max?: number): GUIController;
    addOptions(object: any, property: string, options: GUIOption[]): GUIController;
    addFolder(name: string): GUIFolder;
    open(): GUIFolder;
    close(): GUIFolder;
}
export declare class SketchbookGUI {
    element: HTMLElement;
    scrollElement: HTMLElement;
    folders: GUIFolder[];
    opened: boolean;
    storageKey: string;
    savedSettings: {
        [key: string]: any;
    };
    /** Values saved with the panel's own settings but edited elsewhere (the Settings menu). */
    persisted: {
        object: any;
        property: string;
    }[];
    private headerElement;
    private stateElement;
    private expandedKey;
    private lastSavedJson;
    private lastSaveAt;
    constructor();
    /** Restore and save `object[property]` with the panel's settings without showing a control for it. */
    persist(object: any, property: string, min?: number, max?: number): void;
    addFolder(name: string): GUIFolder;
    add(object: any, property: string, min?: number, max?: number): GUIController;
    addOptions(object: any, property: string, options: GUIOption[]): GUIController;
    private getRootFolder;
    handleChange(controller: GUIController): void;
    save(): void;
    open(): SketchbookGUI;
    close(): SketchbookGUI;
    private setExpanded;
    private collect;
    sync(): void;
    maybeSave(): void;
}
