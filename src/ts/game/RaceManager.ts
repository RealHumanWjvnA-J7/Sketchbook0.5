import * as THREE from 'three';

import { World } from '../world/World';
import { Scenario } from '../world/Scenario';
import { PathNode } from '../world/PathNode';
import { Vehicle } from '../vehicles/Vehicle';
import { Car } from '../vehicles/Car';
import { Character } from '../characters/Character';
import { EntityType } from '../enums/EntityType';
import { IUpdatable } from '../interfaces/IUpdatable';
import { LoadingManager } from '../core/LoadingManager';

/**
 * Race mode overhaul.
 *
 * Adds checkpoint tracking, lap counting, positions / standings, lap timing
 * (current / best / total), checkpoint markers and a HUD on top of the
 * shipped race scenarios. A scenario counts as a race scenario when its
 * checkpoint chain can be recovered from an AI-driven car spawn pointing at
 * a named `Path`, or when its id starts with `race_`.
 */

export interface RaceParticipant
{
	vehicle: Vehicle;
	name: string;
	isPlayer: boolean;

	nextCheckpoint: number;		// index of checkpoint that must be hit next
	totalCheckpointsHit: number;	// checkpoints hit in total (for progress sorting)
	lap: number;				// completed laps
	finished: boolean;
	finishTime: number;			// total race time at finish (seconds)
	finishPosition: number;

	lapStartTime: number;		// race time when current lap started
	bestLapTime: number;		// seconds, Infinity if no lap yet
	lastLapTime: number;		// seconds, 0 if no lap yet
	raceStartTime: number;
}

export interface RaceStanding
{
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

export class RaceManager implements IUpdatable
{
	public updateOrder: number = 4.5;

	public world: World;
	public active: boolean = false;
	public scenarioID: string = null;
	public checkpoints: THREE.Vector3[] = [];
	public checkpointRadius: number = 5;
	public lapsToFinish: number = 3;
	public participants: RaceParticipant[] = [];
	public raceTime: number = 0;
	public playerFinished: boolean = false;

	private pendingScenarioID: string = null;
	private checkpointGroup: THREE.Group = null;
	private nextCheckpointMarker: THREE.Mesh = null;
	private checkpointMarkers: THREE.Mesh[] = [];
	private hudElement: HTMLElement = null;
	private lastHudHtml: string = '';
	private originalLaunchScenario: (scenarioID: string, loadingManager?: LoadingManager) => void;
	private checkpointPulse: number = 0;

	constructor(world: World)
	{
		this.world = world;

		// HUD
		this.hudElement = document.createElement('div');
		this.hudElement.id = 'race-hud';
		this.hudElement.className = 'race-hud';
		this.hudElement.style.display = 'none';
		document.body.appendChild(this.hudElement);

		// Wrap scenario launching so race scenarios start race mode automatically
		this.originalLaunchScenario = world.launchScenario.bind(world);
		const scope = this;

		world.launchScenario = (scenarioID: string, loadingManager?: LoadingManager) =>
		{
			scope.onScenarioLaunch(scenarioID);
			scope.originalLaunchScenario(scenarioID, loadingManager);
		};
	}

	// ------------------------------------------------------------------
	// Scenario hooks
	// ------------------------------------------------------------------

	public isRaceScenario(scenarioID: string): boolean
	{
		if (scenarioID === null || scenarioID === undefined) return false;
		if (scenarioID.indexOf('race_') === 0) return true;
		return this.findCheckpointChain(scenarioID) !== null;
	}

	public getRaceScenarios(): Scenario[]
	{
		return this.world.scenarios.filter((scenario) => this.isRaceScenario(scenario.id));
	}

	private onScenarioLaunch(scenarioID: string): void
	{
		this.deactivate();

		if (this.isRaceScenario(scenarioID))
		{
			this.pendingScenarioID = scenarioID;
			this.patchScenarioDescription(scenarioID);
		}
		else
		{
			this.pendingScenarioID = null;
		}
	}

	private patchScenarioDescription(scenarioID: string): void
	{
		const scenario = this.world.scenarios.find((s) => s.id === scenarioID);
		if (scenario === undefined) return;

		scenario.descriptionTitle = scenario.descriptionTitle || scenario.name || scenarioID;
		scenario.descriptionContent =
			'<b>Race mode.</b> Drive ' + this.lapsToFinish + ' laps as fast as you can.<br>' +
			'Follow the checkpoint markers in order. Lap times, best laps, ' +
			'positions and standings are tracked. First across the finish line wins!<br>' +
			'<small>Restart with <b>Shift + R</b>.</small>';
	}

	// ------------------------------------------------------------------
	// Checkpoint discovery
	// ------------------------------------------------------------------

	private findScenarioRoot(scenarioID: string): THREE.Object3D
	{
		let found: THREE.Object3D = null;
		this.world.graphicsWorld.traverse((child) => {
			if (found !== null) return;
			if (child.name !== scenarioID) return;
			if (child.userData !== undefined && child.userData.hasOwnProperty('data') && child.userData.data === 'scenario')
			{
				found = child;
			}
		});
		return found;
	}

	/**
	 * Recovers the ordered checkpoint loop for a scenario:
	 * scenario root -> AI car spawn -> `first_node` -> Path -> `nextNode` chain.
	 * Returns null when no path can be recovered.
	 */
	public findCheckpointChain(scenarioID: string): THREE.Vector3[] | null
	{
		const scenarioRoot = this.findScenarioRoot(scenarioID);
		if (scenarioRoot === null) return null;

		let firstNodeName: string = null;
		scenarioRoot.traverse((child) => {
			if (firstNodeName !== null) return;
			if (child.userData === undefined) return;
			if (child.userData.hasOwnProperty('data') && child.userData.data === 'spawn')
			{
				if (child.userData.hasOwnProperty('driver') && child.userData.driver === 'ai')
				{
					if (child.userData.hasOwnProperty('first_node'))
					{
						firstNodeName = child.userData.first_node;
					}
				}
			}
		});
		if (firstNodeName === null) return null;

		let firstNode: PathNode = null;
		for (const path of this.world.paths)
		{
			if (path.nodes.hasOwnProperty(firstNodeName))
			{
				firstNode = path.nodes[firstNodeName];
				break;
			}
		}
		if (firstNode === null) return null;

		const chain: PathNode[] = [];
		const seen: { [name: string]: boolean } = {};
		let node: PathNode = firstNode;

		while (node !== undefined && node !== null && !seen[node.object.name])
		{
			seen[node.object.name] = true;
			chain.push(node);
			node = node.nextNode;
			if (chain.length > 4096) break;
		}

		if (chain.length < 3) return null;

		const points: THREE.Vector3[] = chain.map((pathNode) => {
			const p = new THREE.Vector3();
			pathNode.object.getWorldPosition(p);
			return p;
		});

		return points;
	}

	private findPlayerStartPosition(scenarioID: string): THREE.Vector3
	{
		const scenarioRoot = this.findScenarioRoot(scenarioID);
		if (scenarioRoot === null) return null;

		let start: THREE.Vector3 = null;
		scenarioRoot.traverse((child) => {
			if (start !== null) return;
			if (child.userData === undefined) return;
			if (child.userData.hasOwnProperty('data') && child.userData.data === 'spawn')
			{
				if (child.userData.hasOwnProperty('driver') && child.userData.driver === 'player')
				{
					start = new THREE.Vector3();
					child.getWorldPosition(start);
				}
			}
		});
		return start;
	}

	// ------------------------------------------------------------------
	// Setup / teardown
	// ------------------------------------------------------------------

	private trySetupRace(scenarioID: string): boolean
	{
		const rawCheckpoints = this.findCheckpointChain(scenarioID);
		if (rawCheckpoints === null) return false;

		// Rotate checkpoint 0 (start/finish) to the checkpoint nearest the player spawn
		let checkpoints = rawCheckpoints;
		const playerStart = this.findPlayerStartPosition(scenarioID);
		if (playerStart !== null)
		{
			let nearestIndex = 0;
			let nearestDist = Number.POSITIVE_INFINITY;
			for (let i = 0; i < checkpoints.length; i++)
			{
				const d = checkpoints[i].distanceTo(playerStart);
				if (d < nearestDist) { nearestDist = d; nearestIndex = i; }
			}
			if (nearestIndex !== 0)
			{
				checkpoints = checkpoints.slice(nearestIndex).concat(checkpoints.slice(0, nearestIndex));
			}
		}

		const raceVehicles = this.getRaceVehicles();
		if (raceVehicles.length === 0) return false;

		// Wait until (at least) the scenario's own vehicles have spawned
		const expectedSpawns = this.countScenarioCarSpawns(scenarioID);
		if (expectedSpawns > 0 && raceVehicles.length < expectedSpawns) return false;

		// Checkpoint radius from average checkpoint spacing
		let totalSpacing = 0;
		for (let i = 0; i < checkpoints.length; i++)
		{
			totalSpacing += checkpoints[i].distanceTo(checkpoints[(i + 1) % checkpoints.length]);
		}
		const avgSpacing = totalSpacing / checkpoints.length;
		this.checkpointRadius = THREE.MathUtils.clamp(avgSpacing * 0.45, 4, 12);

		this.checkpoints = checkpoints;
		this.scenarioID = scenarioID;
		this.raceTime = 0;
		this.participants = [];
		this.playerFinished = false;

		const playerVehicle = this.getPlayerVehicle();
		const others: Vehicle[] = [];

		for (const vehicle of raceVehicles)
		{
			if (vehicle === playerVehicle) continue;
			if (!this.isOnTrack(vehicle, checkpoints)) continue;
			others.push(vehicle);
		}

		// Player first, then opponents
		let racerNumber = 1;
		if (playerVehicle !== null)
		{
			this.participants.push(this.makeParticipant(playerVehicle, 'You', true));
		}
		for (const vehicle of others)
		{
			this.participants.push(this.makeParticipant(vehicle, 'Racer ' + racerNumber, false));
			racerNumber++;
		}

		this.createCheckpointMarkers();
		this.active = true;
		this.pendingScenarioID = null;

		const scenario = this.world.scenarios.find((s) => s.id === scenarioID);
		const title = scenario !== undefined ? (scenario.name || scenarioID) : scenarioID;
		this.world.console?.addMessage('Race started: ' + title + ' — ' + this.lapsToFinish + ' laps, ' + this.participants.length + ' drivers.');
		return true;
	}

	private makeParticipant(vehicle: Vehicle, name: string, isPlayer: boolean): RaceParticipant
	{
		const checkpoints = this.checkpoints;
		let currentIdx = 0;
		let nearestDist = Number.POSITIVE_INFINITY;
		for (let i = 0; i < checkpoints.length; i++)
		{
			const d = checkpoints[i].distanceTo(vehicle.position);
			if (d < nearestDist) { nearestDist = d; currentIdx = i; }
		}

		return {
			vehicle,
			name,
			isPlayer,
			nextCheckpoint: checkpoints.length > 0 ? (currentIdx + 1) % checkpoints.length : 0,
			totalCheckpointsHit: 0,
			lap: 0,
			finished: false,
			finishTime: 0,
			finishPosition: 0,
			lapStartTime: 0,
			bestLapTime: Number.POSITIVE_INFINITY,
			lastLapTime: 0,
			raceStartTime: 0,
		};
	}

	private isOnTrack(vehicle: Vehicle, checkpoints: THREE.Vector3[]): boolean
	{
		if (checkpoints.length === 0) return false;
		let nearestDist = Number.POSITIVE_INFINITY;
		for (const checkpoint of checkpoints)
		{
			const d = checkpoint.distanceTo(vehicle.position);
			if (d < nearestDist) nearestDist = d;
		}
		return nearestDist < 50;
	}

	private countScenarioCarSpawns(scenarioID: string): number
	{
		const scenarioRoot = this.findScenarioRoot(scenarioID);
		if (scenarioRoot === null) return 0;

		let count = 0;
		scenarioRoot.traverse((child) => {
			if (child.userData === undefined) return;
			if (child.userData.hasOwnProperty('data') && child.userData.data === 'spawn')
			{
				const type = child.userData.type;
				if (type === 'car') count++;
			}
		});
		return count;
	}

	private getRaceVehicles(): Vehicle[]
	{
		return this.world.vehicles.filter((vehicle) => {
			if (vehicle.entityType !== EntityType.Car) return false;
			if (vehicle.controllingCharacter === undefined || vehicle.controllingCharacter === null) return false;
			return true;
		});
	}

	private getPlayerVehicle(): Vehicle
	{
		const receiver = this.world.inputManager.inputReceiver as Character;
		if (receiver !== undefined && receiver !== null && receiver.controlledObject !== undefined && receiver.controlledObject !== null)
		{
			const controlled = receiver.controlledObject as Vehicle;
			if (controlled.entityType === EntityType.Car) return controlled;
		}

		// Fallback: find a character-controlled car that isn't AI-driven
		for (const character of this.world.characters)
		{
			if (character.controlledObject === undefined || character.controlledObject === null) continue;
			const controlled = character.controlledObject as Vehicle;
			if (controlled.entityType !== EntityType.Car) continue;
			if (this.world.inputManager.inputReceiver === character) return controlled;
		}
		return null;
	}

	private createCheckpointMarkers(): void
	{
		this.removeCheckpointMarkers();

		this.checkpointGroup = new THREE.Group();
		this.checkpointGroup.name = 'RaceCheckpoints';

		const ringGeo = new THREE.TorusGeometry(this.checkpointRadius, 0.15, 8, 32);
		const postGeo = new THREE.SphereGeometry(0.35, 12, 12);

		for (let i = 0; i < this.checkpoints.length; i++)
		{
			const isStartFinish = i === 0;
			const mat = new THREE.MeshBasicMaterial({
				color: isStartFinish ? 0xffffff : 0x999999,
				transparent: true,
				opacity: 0.35,
				depthWrite: false,
			});
			const marker = new THREE.Mesh(ringGeo.clone(), mat);
			marker.name = 'Checkpoint_' + i;
			marker.position.copy(this.checkpoints[i]);
			marker.position.y += 1.5;
			// Rings stand upright; tilt them to face along track
			marker.rotation.x = Math.PI / 2;
			marker.renderOrder = 999;
			this.checkpointGroup.add(marker);
			this.checkpointMarkers.push(marker);

			const postMat = new THREE.MeshBasicMaterial({
				color: isStartFinish ? 0xffffff : 0x999999,
				transparent: true,
				opacity: 0.9,
			});
			const post = new THREE.Mesh(postGeo.clone(), postMat);
			post.position.copy(this.checkpoints[i]);
			post.position.y += 1.2;
			post.name = 'CheckpointPost_' + i;
			this.checkpointGroup.add(post);
		}

		// Highlight marker for the next checkpoint
		const nextMat = new THREE.MeshBasicMaterial({
			color: 0xffffff,
			transparent: true,
			opacity: 0.85,
			depthWrite: false,
		});
		this.nextCheckpointMarker = new THREE.Mesh(ringGeo.clone(), nextMat);
		this.nextCheckpointMarker.name = 'NextCheckpoint';
		this.nextCheckpointMarker.rotation.x = Math.PI / 2;
		this.nextCheckpointMarker.renderOrder = 1000;
		this.checkpointGroup.add(this.nextCheckpointMarker);

		this.world.graphicsWorld.add(this.checkpointGroup);
	}

	private removeCheckpointMarkers(): void
	{
		if (this.checkpointGroup !== null)
		{
			this.world.graphicsWorld.remove(this.checkpointGroup);
			this.checkpointGroup.traverse((child) => {
				if (child instanceof THREE.Mesh)
				{
					child.geometry.dispose();
					if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
					else child.material.dispose();
				}
			});
		}
		this.checkpointGroup = null;
		this.checkpointMarkers = [];
		this.nextCheckpointMarker = null;
	}

	public deactivate(): void
	{
		this.active = false;
		this.pendingScenarioID = null;
		this.scenarioID = null;
		this.participants = [];
		this.checkpoints = [];
		this.raceTime = 0;
		this.playerFinished = false;
		this.removeCheckpointMarkers();
		if (this.hudElement !== null)
		{
			this.hudElement.style.display = 'none';
			this.hudElement.innerHTML = '';
			this.lastHudHtml = '';
		}
	}

	// ------------------------------------------------------------------
	// Update
	// ------------------------------------------------------------------

	public update(timeStep: number, unscaledTimeStep?: number): void
	{
		// Try to bring up a pending race once scenario assets are in place
		if (!this.active && this.pendingScenarioID !== null)
		{
			this.trySetupRace(this.pendingScenarioID);
		}

		if (!this.active) return;

		// Make sure vehicles still exist (scenario restarts clear entities)
		this.participants = this.participants.filter((p) =>
			p.vehicle !== null && p.vehicle.world !== undefined && p.vehicle.world !== null);

		this.raceTime += timeStep;
		this.checkpointPulse += timeStep;

		this.checkCheckpoints();
		this.updateMarkers();
		this.updateHUD();
	}

	private checkCheckpoints(): void
	{
		if (this.checkpoints.length === 0) return;

		for (const participant of this.participants)
		{
			if (participant.finished) continue;

			const vehicle = participant.vehicle;
			if (vehicle === null || vehicle.world === undefined || vehicle.world === null) continue;

			const target = this.checkpoints[participant.nextCheckpoint];
			if (target === undefined) continue;

			const dist = vehicle.position.distanceTo(target);
			if (dist < this.checkpointRadius)
			{
				this.onCheckpointHit(participant, participant.nextCheckpoint);
			}
		}
	}

	private onCheckpointHit(participant: RaceParticipant, checkpointIndex: number): void
	{
		const checkpointCount = this.checkpoints.length;

		participant.totalCheckpointsHit++;

		if (checkpointIndex === 0 && participant.totalCheckpointsHit > 1)
		{
			// Start/finish line: complete a lap
			const lapTime = this.raceTime - participant.lapStartTime;
			participant.lapStartTime = this.raceTime;
			participant.lastLapTime = lapTime;
			participant.lap++;

			if (lapTime < participant.bestLapTime)
			{
				participant.bestLapTime = lapTime;
				if (participant.isPlayer) this.saveBestLap(lapTime);
			}

			if (participant.isPlayer)
			{
				this.world.console?.addMessage('Lap ' + participant.lap + ' — ' + formatTime(lapTime) +
					' (best ' + (participant.bestLapTime === Number.POSITIVE_INFINITY ? '—' : formatTime(participant.bestLapTime)) + ')');
			}

			if (participant.lap >= this.lapsToFinish)
			{
				participant.finished = true;
				participant.finishTime = this.raceTime - participant.raceStartTime;
				const finishedCount = this.participants.filter((p) => p.finished).length;
				participant.finishPosition = finishedCount;
				if (participant.isPlayer) this.playerFinished = true;

				this.world.console?.addMessage(
					(participant.isPlayer ? 'You' : participant.name) + ' finished ' +
					positionName(participant.finishPosition) + ' — total ' + formatTime(participant.finishTime));

				return;
			}
		}
		else if (checkpointIndex === 0 && participant.totalCheckpointsHit === 1)
		{
			// Crossing start/finish at race start
		}

		participant.nextCheckpoint = (checkpointIndex + 1) % checkpointCount;
	}

	// ------------------------------------------------------------------
	// Standings
	// ------------------------------------------------------------------

	private computeProgress(participant: RaceParticipant): number
	{
		const checkpointCount = this.checkpoints.length;
		if (checkpointCount === 0) return 0;

		const next = participant.nextCheckpoint;
		const lastHit = (next + checkpointCount - 1) % checkpointCount;
		const cur = this.checkpoints[lastHit];
		const dest = this.checkpoints[next];

		let frac = 0;
		if (cur !== undefined && dest !== undefined && participant.vehicle !== null)
		{
			const seg = dest.clone().sub(cur);
			const segLen = seg.length();
			if (segLen > 0.001)
			{
				const rel = participant.vehicle.position.clone().sub(cur);
				let t = rel.dot(seg.normalize()) / segLen;
				t = THREE.MathUtils.clamp(t, 0, 1);
				frac = t;
			}
		}

		return participant.totalCheckpointsHit + frac;
	}

	public getStandings(): RaceStanding[]
	{
		const checkpointCount = this.checkpoints.length;
		const lapsToFinish = this.lapsToFinish;

		const standings = this.participants.map((p) => ({
			name: p.name,
			isPlayer: p.isPlayer,
			position: 0,
			lap: Math.min(p.lap, lapsToFinish),
			lapsToFinish,
			nextCheckpoint: p.nextCheckpoint,
			checkpoints: checkpointCount,
			progress: this.computeProgress(p),
			finished: p.finished,
			finishTime: p.finishTime,
		}));

		standings.sort((a, b) => {
			if (a.finished && b.finished) return a.finishTime - b.finishTime;
			if (a.finished) return -1;
			if (b.finished) return 1;
			return b.progress - a.progress;
		});

		for (let i = 0; i < standings.length; i++) standings[i].position = i + 1;
		return standings;
	}

	private updateMarkers(): void
	{
		if (this.checkpointGroup === null) return;

		const player = this.participants.find((p) => p.isPlayer);
		const nextCheckpoint = player !== undefined ? player.nextCheckpoint : 0;

		// Hide per-checkpoint rings, show only upcoming + start/finish to reduce clutter
		for (let i = 0; i < this.checkpointMarkers.length; i++)
		{
			const marker = this.checkpointMarkers[i];
			const isActive = i === nextCheckpoint || i === 0;
			marker.visible = isActive;
		}

		if (this.nextCheckpointMarker !== null)
		{
			const target = this.checkpoints[nextCheckpoint];
			if (target !== undefined)
			{
				this.nextCheckpointMarker.position.copy(target);
				this.nextCheckpointMarker.position.y += 1.5;
				this.nextCheckpointMarker.scale.setScalar(1 + 0.08 * Math.sin(this.checkpointPulse * 5));
			}
		}

		// Orient rings to face checkpoint ahead
		const pulse = 1 + 0.05 * Math.sin(this.checkpointPulse * 4);
		for (const marker of this.checkpointMarkers)
		{
			marker.scale.setScalar(pulse);
		}
	}

	private updateHUD(): void
	{
		if (this.hudElement === null) return;

		const standings = this.getStandings();
		const player = standings.find((s) => s.isPlayer);
		const playerParticipant = this.participants.find((p) => p.isPlayer);

		const speedKmh = playerParticipant !== undefined && playerParticipant.vehicle !== null
			? ((playerParticipant.vehicle as Car).speed !== undefined
				? Math.abs((playerParticipant.vehicle as Car).speed) * 3.6
				: playerParticipant.vehicle.collision.velocity.length() * 3.6)
			: 0;

		const position = player !== undefined ? player.position : 1;
		const totalRacers = standings.length;
		const checkpoint = player !== undefined ? player.nextCheckpoint : 0;
		const checkpoints = player !== undefined ? player.checkpoints : 0;

		const lapDisplay = playerParticipant !== undefined
			? (playerParticipant.finished ? this.lapsToFinish : Math.min(playerParticipant.lap + 1, this.lapsToFinish))
			: 1;

		const currentLapTime = playerParticipant !== undefined && !playerParticipant.finished
			? this.raceTime - playerParticipant.lapStartTime : 0;
		const bestLap = playerParticipant !== undefined && playerParticipant.bestLapTime !== Number.POSITIVE_INFINITY
			? playerParticipant.bestLapTime : this.loadBestLap();

		const scenario = this.world.scenarios.find((s) => s.id === this.scenarioID);
		const title = scenario !== undefined ? (scenario.name || this.scenarioID) : (this.scenarioID || 'Race');

		let html = '';
		html += '<div class="race-hud-title">' + escapeHTML(title) + '</div>';
		html += '<div class="race-hud-grid">';
		html += hudCell('Position', String(position) + ' / ' + String(totalRacers));
		html += hudCell('Lap', String(lapDisplay) + ' / ' + String(this.lapsToFinish));
		html += hudCell('Checkpoint', String(checkpoint) + ' / ' + String(Math.max(0, checkpoints - 1)));
		html += hudCell('Speed', String(Math.round(speedKmh)) + ' km/h');
		html += '</div>';

		html += '<div class="race-hud-times">';
		html += timeRow('Current lap', currentLapTime > 0 || (playerParticipant !== undefined && !playerParticipant.finished) ? formatTime(currentLapTime) : '—');
		html += timeRow('Last lap', playerParticipant !== undefined && playerParticipant.lastLapTime > 0 ? formatTime(playerParticipant.lastLapTime) : '—');
		html += timeRow('Best lap', bestLap !== null && bestLap !== Number.POSITIVE_INFINITY && bestLap > 0 ? formatTime(bestLap) : '—');
		html += timeRow('Total', formatTime(this.raceTime));
		html += '</div>';

		html += '<div class="race-hud-standings"><div class="race-hud-subtitle">Standings</div>';
		html += '<table><tbody>';
		for (const standing of standings)
		{
			html += '<tr class="' + (standing.isPlayer ? 'race-hud-you' : '') + (standing.finished ? ' race-hud-finished' : '') + '">' +
				'<td class="race-hud-pos">' + standing.position + '</td>' +
				'<td class="race-hud-name">' + escapeHTML(standing.name) + '</td>' +
				'<td class="race-hud-lap">' + (standing.finished ? 'Finished' : 'L' + (standing.lap + 1) + ' CP' + standing.nextCheckpoint) + '</td>' +
				'<td class="race-hud-time">' + (standing.finished ? formatTime(standing.finishTime) : '') + '</td>' +
				'</tr>';
		}
		html += '</tbody></table></div>';

		if (this.playerFinished || (playerParticipant !== undefined && playerParticipant.finished))
		{
			const myPosition = player !== undefined ? player.position : 0;
			html += '<div class="race-hud-banner">' +
				(myPosition === 1 ? 'Victory!' : 'Race complete') +
				'<span>' + positionName(myPosition) + ' place</span>' +
				'<small>Shift + R to restart</small></div>';
		}

		if (html !== this.lastHudHtml)
		{
			this.hudElement.innerHTML = html;
			this.lastHudHtml = html;
		}
		this.hudElement.style.display = 'block';
	}

	// ------------------------------------------------------------------
	// Best lap persistence
	// ------------------------------------------------------------------

	private bestLapKey(): string
	{
		return 'sketchbook.bestLap.' + (this.scenarioID || 'race');
	}

	private loadBestLap(): number
	{
		try
		{
			const raw = window.localStorage.getItem(this.bestLapKey());
			if (raw === null) return Number.POSITIVE_INFINITY;
			const value = parseFloat(raw);
			return isNaN(value) ? Number.POSITIVE_INFINITY : value;
		}
		catch (e) { return Number.POSITIVE_INFINITY; }
	}

	private saveBestLap(lapTime: number): void
	{
		try
		{
			const existing = this.loadBestLap();
			if (lapTime < existing) window.localStorage.setItem(this.bestLapKey(), String(lapTime));
		}
		catch (e) { /* ignore */ }
	}
}

// ----------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------

export function formatTime(seconds: number): string
{
	if (!isFinite(seconds) || seconds < 0) seconds = 0;
	const minutes = Math.floor(seconds / 60);
	const secs = Math.floor(seconds % 60);
	const millis = Math.floor((seconds % 1) * 1000);
	return String(minutes).padStart(2, '0') + ':' + String(secs).padStart(2, '0') + '.' + String(millis).padStart(3, '0');
}

export function positionName(position: number): string
{
	const n = Math.max(1, Math.floor(position));
	const suffixes = ['th', 'st', 'nd', 'rd'];
	const v = n % 100;
	const suffix = suffixes[(v - 20) % 10] || suffixes[v] || suffixes[0];
	return String(n) + suffix;
}

function hudCell(label: string, value: string, sub?: string): string
{
	return '<div class="race-hud-cell"><span class="race-hud-label">' + escapeHTML(label) + '</span>' +
		'<span class="race-hud-value">' + escapeHTML(value) + '</span>' +
		(sub !== undefined ? '<span class="race-hud-sub">' + escapeHTML(sub) + '</span>' : '') + '</div>';
}

function timeRow(label: string, value: string): string
{
	return '<div class="race-hud-time-row"><span>' + escapeHTML(label) + '</span><span>' + escapeHTML(value) + '</span></div>';
}

function escapeHTML(text: string): string
{
	return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
