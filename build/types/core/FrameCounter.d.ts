/**
 * Flat black / white / greyscale performance counter.
 * Replaces vendored Stats.js panels. API-compatible with begin()/end().
 */
export declare class FrameCounter {
    element: HTMLElement;
    domElement: HTMLElement;
    dom: HTMLElement;
    private beginTime;
    private prevTime;
    private frames;
    private fpsValue;
    private msValue;
    private memValue;
    private fpsEl;
    private msEl;
    private memEl;
    private graphCanvas;
    private graphContext;
    private history;
    private historyMaxLength;
    constructor();
    begin(): void;
    end(): number;
    update(): number;
    addPanel(panel: any): any;
    showPanel(id: number): void;
    setMode(id: number): void;
    private render;
    private drawGraph;
}
