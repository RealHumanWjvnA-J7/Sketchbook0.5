import * as THREE from 'three';
import { World } from '../world/World';
import { Scenario } from '../world/Scenario';
import { Vehicle } from '../vehicles/Vehicle';
import { IUpdatable } from '../interfaces/IUpdatable';
/**
 * Race mode overhaul.
 *
 * Adds checkpoint tracking, lap counting, positions / standings, lap timing
 * (current / best / total), checkpoint markers and a HUD on top of the
 * shipped race scenarios. A scenario counts as a race scenario when its
 * checkpoint chain can be recovered from an AI-driven car spawn pointing at
 * a named `Path`, or when its id starts with `race_`.
 */
export interface RaceParticipant {
    vehicle: Vehicle;
    name: string;
    isPlayer: boolean;
    nextCheckpoint: number;
    totalCheckpointsHit: number;
    lap: number;
    finished: boolean;
    finishTime: number;
    finishPosition: number;
    lapStartTime: number;
    bestLapTime: number;
    lastLapTime: number;
    raceStartTime: number;
}
export interface RaceStanding {
    name: string;
    isPlayer: boolean;
    position: number;
    lap: number;
    lapsToFinish: number;
    nextCheckpoint: number;
    checkpoints: number;
    progress: number;
    finished: boolean;
    finishTime: number;
}
export declare class RaceManager implements IUpdatable {
    updateOrder: number;
    world: World;
    active: boolean;
    scenarioID: string;
    checkpoints: THREE.Vector3[];
    checkpointRadius: number;
    lapsToFinish: number;
    participants: RaceParticipant[];
    raceTime: number;
    playerFinished: boolean;
    private pendingScenarioID;
    private checkpointGroup;
    private nextCheckpointMarker;
    private checkpointMarkers;
    private hudElement;
    private lastHudHtml;
    private originalLaunchScenario;
    private checkpointPulse;
    constructor(world: World);
    isRaceScenario(scenarioID: string): boolean;
    getRaceScenarios(): Scenario[];
    private onScenarioLaunch;
    private patchScenarioDescription;
    private findScenarioRoot;
    /**
     * Recovers the ordered checkpoint loop for a scenario:
     * scenario root -> AI car spawn -> `first_node` -> Path -> `nextNode` chain.
     * Returns null when no path can be recovered.
     */
    findCheckpointChain(scenarioID: string): THREE.Vector3[] | null;
    private findPlayerStartPosition;
    private trySetupRace;
    private makeParticipant;
    private isOnTrack;
    private countScenarioCarSpawns;
    private getRaceVehicles;
    private getPlayerVehicle;
    private createCheckpointMarkers;
    private removeCheckpointMarkers;
    deactivate(): void;
    update(timeStep: number, unscaledTimeStep?: number): void;
    private checkCheckpoints;
    private onCheckpointHit;
    private computeProgress;
    getStandings(): RaceStanding[];
    private updateMarkers;
    private updateHUD;
    private bestLapKey;
    private loadBestLap;
    private saveBestLap;
}
export declare function formatTime(seconds: number): string;
export declare function positionName(position: number): string;
