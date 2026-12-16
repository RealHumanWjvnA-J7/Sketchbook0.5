import { World } from '../world/World';
import { NetworkManager, LOBBY_NAMES, AdminUserRow } from '../net/NetworkManager';
import { ChatChannel } from '../net/types';
import { PAD_BUTTONS } from '../core/GamepadLayout';

type Screen = 'main' | 'play' | 'settings' | 'account' | 'admin' | 'lobbies' | 'controller' | 'players';

interface SettingOption
{
	label: string;
	value: any;
}

interface SettingRow
{
	key: string;
	label: string;
	section?: string;
	min?: number;
	max?: number;
	step?: number;
	options?: SettingOption[];
	handler?: (value: any) => void;
}

export class MenuManager
{
	public world: World;
	public network: NetworkManager;
	public visible: boolean = true;
	public screen: Screen = 'main';
	public chatHidden: boolean = false;

	private root: HTMLElement;
	private panel: HTMLElement;
	private content: HTMLElement;
	private chat: HTMLElement;
	private chatLog: HTMLElement;
	private chatInput: HTMLInputElement;
	private channel: ChatChannel = 'global';
	private status: HTMLElement;
	private adminTimer: number = null;
	private playersTimer: number = null;

	private settings: SettingRow[] = [];

	constructor(world: World, network: NetworkManager)
	{
		this.world = world;
		this.network = network;

		this.root = document.createElement('div');
		this.root.id = 'menu-root';
		this.root.className = 'menu-root';

		this.panel = document.createElement('div');
		this.panel.className = 'menu-panel';

		const logo = document.createElement('div');
		logo.className = 'menu-logo';
		logo.textContent = 'SKETCHBOOK';
		this.panel.appendChild(logo);

		this.status = document.createElement('div');
		this.status.className = 'menu-status';
		this.panel.appendChild(this.status);

		this.content = document.createElement('div');
		this.content.className = 'menu-content';
		this.panel.appendChild(this.content);

		this.root.appendChild(this.panel);
		document.body.appendChild(this.root);

		this.buildChat();
		this.buildSettings();

		network.onAuthChanged.push(() => this.refreshStatus());
		network.onLobbiesChanged.push(() => { if (this.screen === 'lobbies') this.showLobbies(); });
		network.onChatMessage.push((msg) => this.appendChat(msg));
		network.onChatCleared.push(() => this.clearChat());
		network.onNotice.push((msg) => this.setStatus(msg));

		this.applyTransparency();
		this.applyChatVisibility();
		this.showMainMenu();
	}

	// ------------------------------------------------------------------
	// Screens
	// ------------------------------------------------------------------

	public showMainMenu(): void
	{
		this.world.inputManager?.resetReceiverControls();
		if (this.world.carSpawner !== undefined && this.world.carSpawner.active) this.world.carSpawner.cancel();
		if (document.pointerLockElement !== null) document.exitPointerLock();

		this.world.setMenuVisible(true);
		this.visible = true;
		document.body.classList.add('menu-open');
		this.screen = 'main';
		this.root.style.display = 'flex';
		this.clear();

		this.addTitle('Main menu');
		this.addButton('Play', () => this.showPlayMenu(), true);
		if (this.network.inMultiplayer)
		{
			this.addButton('Players (' + (this.network.getRemotePlayerList().length + 1) + ')', () => this.showPlayers());
			this.addButton('Leave ' + this.network.lobby, () => {
				const lobby = this.network.lobby;
				this.network.leaveLobby();
				this.world.console?.addMessage('Left ' + lobby + '. Singleplayer.');
				this.showMainMenu();
			});
		}
		this.addButton('Settings', () => this.showSettings());
		this.addButton('Account Settings', () => this.showAccount());

		if (this.network.isAdmin) this.addButton('Admin', () => this.showAdmin());

		this.addNote(this.network.isSignedIn()
			? 'Playing as ' + this.network.username + (this.network.isAdmin ? ' (admin)' : '')
			: 'Not signed in — singleplayer is still available.');
		this.refreshStatus();
	}

	public showPlayMenu(): void
	{
		this.screen = 'play';
		this.clear();
		this.addTitle('Play');
		this.addButton('Play Singleplayer', () => this.startSingleplayer(), true);
		this.addButton('Play Multiplayer', () => this.showLobbies());
		this.addButton('Back', () => this.showMainMenu());
	}

	public showLobbies(): void
	{
		this.screen = 'lobbies';
		this.clear();
		this.addTitle('Multiplayer lobbies');

		if (!this.network.isSignedIn())
		{
			this.addNote('Set a User Name to join a lobby.');
		}

		const counts = this.network.getLobbyCounts();
		for (const lobby of LOBBY_NAMES)
		{
			this.addButton(lobby + '  (' + (counts[lobby] || 0) + ')', () => {
				if (!this.network.isSignedIn())
				{
					this.setStatus('Set a User Name first for ' + lobby + '.');
					this.showAccount();
					return;
				}
				this.network.joinLobby(lobby);
				this.startMultiplayer();
			}, counts[lobby] > 0);
		}
		this.addButton('Back', () => this.showPlayMenu());
	}

	public showSettings(): void
	{
		this.screen = 'settings';
		this.clear();
		this.addTitle('Settings');

		let currentSection = '';
		for (const setting of this.settings)
		{
			if (setting.section !== undefined && setting.section !== currentSection)
			{
				currentSection = setting.section;
				this.addSection(currentSection);
			}

			const value = this.world.params[setting.key];
			if (setting.options !== undefined) this.addSelect(setting.label, value, setting.options, (v) => this.changeSetting(setting, v));
			else if (typeof value === 'boolean') this.addCheckbox(setting.label, value, (v) => this.changeSetting(setting, v));
			else if (typeof value === 'number') this.addSlider(setting.label, value, setting.min || 0, setting.max || 1, setting.step || 0.01, (v) => this.changeSetting(setting, v));
			if (setting.key === 'Controller_Invert_Y') this.addButton('Controller setup / test', () => this.showController());
		}

		this.addButton('Back', () => this.showMainMenu());
	}

	/**
	 * Live controller test + guided setup. The setup asks for each control in turn and stores
	 * the result for that controller, for pads the browser doesn't map as standard.
	 */
	public showController(): void
	{
		const gamepads = this.world.inputManager?.gamepadManager;
		this.screen = 'controller';
		this.clear();
		this.addTitle('Controller');
		if (gamepads === undefined) { this.addNote('Controller support is unavailable.'); this.addButton('Back', () => this.showSettings()); return; }

		if (!this.controllerListening)
		{
			this.controllerListening = true;
			gamepads.onSetupChanged.push(() => { if (this.screen === 'controller') this.renderController(); });
		}

		const info = document.createElement('div');
		info.className = 'menu-note controller-info';
		this.content.appendChild(info);

		const prompt = document.createElement('div');
		prompt.className = 'controller-prompt';
		this.content.appendChild(prompt);

		this.addNote('On this screen A / B / X / Y and the bumpers only light up their boxes. With the controller: D-pad moves, Menu (Start) selects, View goes back.');

		const grid = document.createElement('div');
		grid.className = 'controller-grid';
		for (const name of PAD_BUTTONS)
		{
			const cell = document.createElement('div');
			cell.className = 'controller-cell';
			cell.dataset.control = name;
			cell.textContent = name;
			grid.appendChild(cell);
		}
		this.content.appendChild(grid);

		const analog = document.createElement('div');
		analog.className = 'controller-analog';
		for (const stick of ['L', 'R'])
		{
			const box = document.createElement('div');
			box.className = 'controller-stick';
			box.dataset.stick = stick;
			const dot = document.createElement('div');
			dot.className = 'controller-dot';
			box.appendChild(dot);
			const label = document.createElement('span');
			label.textContent = stick + ' stick';
			box.appendChild(label);
			analog.appendChild(box);
		}
		for (const trigger of ['LT', 'RT'])
		{
			const bar = document.createElement('div');
			bar.className = 'controller-bar';
			bar.dataset.trigger = trigger;
			const fill = document.createElement('div');
			fill.className = 'controller-fill';
			bar.appendChild(fill);
			const label = document.createElement('span');
			label.textContent = trigger;
			bar.appendChild(label);
			analog.appendChild(bar);
		}
		this.content.appendChild(analog);

		const raw = document.createElement('div');
		raw.className = 'menu-note controller-raw';
		this.content.appendChild(raw);

		this.addButton('Set up controller (press each button)', () => { gamepads.startSetup(); this.renderController(); }, true).dataset.role = 'setup-start';
		this.addButton('Skip this control', () => gamepads.skipSetupStep()).dataset.role = 'setup-skip';
		this.addButton('Cancel setup', () => gamepads.cancelSetup()).dataset.role = 'setup-cancel';
		this.addButton('Reset to automatic layout', () => { gamepads.resetLayout(); this.renderController(); }).dataset.role = 'setup-reset';
		this.addButton('Back', () => { gamepads.cancelSetup(); this.showSettings(); }).dataset.role = 'back';

		this.renderController();
		const tick = () =>
		{
			if (this.screen !== 'controller' || !this.visible) return;
			this.renderControllerLive();
			window.requestAnimationFrame(tick);
		};
		window.requestAnimationFrame(tick);
	}

	private controllerListening: boolean = false;

	private renderController(): void
	{
		const gamepads = this.world.inputManager?.gamepadManager;
		if (gamepads === undefined) return;
		const setup = gamepads.getSetupState();
		const prompt = this.content.querySelector('.controller-prompt') as HTMLElement;
		if (prompt !== null)
		{
			prompt.textContent = setup.active
				? 'Step ' + setup.step + ' / ' + setup.total + ': ' + setup.prompt + (setup.message ? '  —  ' + setup.message : '')
				: (setup.message || 'Press buttons and move the sticks: the matching boxes light up. If one is wrong or missing, run the setup.');
			prompt.classList.toggle('active', setup.active);
		}
		const show = (role: string, visible: boolean) =>
		{
			const el = this.content.querySelector('[data-role="' + role + '"]') as HTMLElement;
			if (el !== null) el.style.display = visible ? '' : 'none';
		};
		show('setup-start', !setup.active);
		show('setup-reset', !setup.active);
		show('setup-skip', setup.active);
		show('setup-cancel', setup.active);
		this.renderControllerLive();
	}

	private renderControllerLive(): void
	{
		const gamepads = this.world.inputManager?.gamepadManager;
		if (gamepads === undefined) return;
		const status = gamepads.getStatus();
		const info = this.content.querySelector('.controller-info') as HTMLElement;
		const raw = this.content.querySelector('.controller-raw') as HTMLElement;
		if (info === null || raw === null) return;

		if (status === null)
		{
			info.textContent = 'No controller detected. Connect it, then press any button (browsers hide controllers until a button is pressed).';
			raw.textContent = '';
			return;
		}
		info.textContent = status.id + '  ·  browser mapping: ' + (status.mapping || 'non-standard') + '  ·  layout: ' + status.layoutName;

		for (const name of PAD_BUTTONS)
		{
			const cell = this.content.querySelector('.controller-cell[data-control="' + name + '"]') as HTMLElement;
			if (cell !== null) cell.classList.toggle('on', status.state.buttons[name] > 0.5);
		}
		const sticks: { [key: string]: [number, number] } = { L: [status.state.axes.LX, status.state.axes.LY], R: [status.state.axes.RX, status.state.axes.RY] };
		for (const key of Object.keys(sticks))
		{
			const dot = this.content.querySelector('.controller-stick[data-stick="' + key + '"] .controller-dot') as HTMLElement;
			if (dot !== null)
			{
				dot.style.left = (50 + sticks[key][0] * 40) + '%';
				dot.style.top = (50 + sticks[key][1] * 40) + '%';
			}
		}
		for (const trigger of ['LT', 'RT'])
		{
			const fill = this.content.querySelector('.controller-bar[data-trigger="' + trigger + '"] .controller-fill') as HTMLElement;
			if (fill !== null) fill.style.height = Math.round(status.state.buttons[trigger] * 100) + '%';
		}

		const pressed = status.rawButtons.map((v, i) => v > 0.5 ? String(i) : '').filter((s) => s !== '');
		const axes = status.rawAxes.map((v, i) => i + ':' + (v >= 0 ? '+' : '') + v.toFixed(2));
		raw.textContent = 'Raw buttons down: ' + (pressed.length > 0 ? pressed.join(', ') : 'none') + '   ·   raw axes: ' + axes.join('  ');
	}

	public showAccount(): void
	{
		this.screen = 'account';
		this.clear();
		this.addTitle('Account Settings');

		const userName = this.addInput('User Name');
		userName.value = this.network.username;

		this.addButton('Save User Name', () => {
			this.network.setUserName(userName.value).then(() => this.showAccount()).catch((e) => this.setStatus(e.message));
		}, true);
		this.addButton('Log out', () => {
			this.network.logOut().then(() => this.showAccount()).catch((e) => this.setStatus(e.message));
		});

		this.addNote('Playing as: ' + (this.network.username || 'none'));
		this.addNote('Firebase: ' + (this.network.enabled ? 'online' : 'offline'));

		this.addButton('Back', () => this.showMainMenu());
	}

	public showAdmin(): void
	{
		if (!this.network.isAdmin)
		{
			this.setStatus('Admin only.');
			this.showMainMenu();
			return;
		}

		this.screen = 'admin';
		this.clear();
		this.addTitle('Admin');
		this.addNote('Live users, lobbies, ban/kick.');

		const tableWrap = document.createElement('div');
		tableWrap.className = 'menu-table-wrap';
		const table = document.createElement('table');
		table.className = 'menu-table';
		table.innerHTML = '<thead><tr><th>User</th><th>Status</th><th>Lobby</th><th>Actions</th></tr></thead>';
		const tbody = document.createElement('tbody');
		tbody.className = 'admin-rows';
		table.appendChild(tbody);
		tableWrap.appendChild(table);
		this.content.appendChild(tableWrap);

		this.refreshAdminRows();
		if (this.adminTimer !== null) window.clearInterval(this.adminTimer);
		this.adminTimer = window.setInterval(() => { if (this.screen === 'admin') this.refreshAdminRows(); }, 5000);

		this.addButton('Back', () => {
			if (this.adminTimer !== null) { window.clearInterval(this.adminTimer); this.adminTimer = null; }
			this.showMainMenu();
		});
	}

	/** Who's in the lobby, how far away, and a way to meet up. */
	public showPlayers(): void
	{
		if (!this.network.inMultiplayer) { this.showMainMenu(); return; }
		this.screen = 'players';
		this.clear();
		this.addTitle('Players in ' + this.network.lobby);
		const summary = document.createElement('div');
		summary.className = 'menu-note players-summary';
		this.content.appendChild(summary);

		const tableWrap = document.createElement('div');
		tableWrap.className = 'menu-table-wrap';
		const table = document.createElement('table');
		table.className = 'menu-table';
		table.innerHTML = '<thead><tr><th>Player</th><th>Distance</th><th>Status</th><th></th></tr></thead>';
		const tbody = document.createElement('tbody');
		tbody.className = 'player-rows';
		table.appendChild(tbody);
		tableWrap.appendChild(table);
		this.content.appendChild(tableWrap);

		const render = () =>
		{
			if (this.screen !== 'players') return;
			const rows = this.network.getRemotePlayerList();
			const ping = this.network.getNetworkMetrics().pingMs;
			summary.textContent = (rows.length + 1) + ' in lobby · you are ' + this.network.username + (ping > 0 ? ' · ping ' + Math.round(ping) + ' ms' : '');
			tbody.innerHTML = '';
			if (rows.length === 0)
			{
				const tr = document.createElement('tr'); const td = document.createElement('td');
				td.colSpan = 4; td.textContent = 'Nobody else here yet.';
				tr.appendChild(td); tbody.appendChild(tr);
			}
			for (const row of rows)
			{
				const tr = document.createElement('tr');
				for (const text of [row.username, row.distance < 1000 ? Math.round(row.distance) + ' m' : (row.distance / 1000).toFixed(1) + ' km', row.inVehicle ? 'in a vehicle' : 'on foot'])
				{
					const td = document.createElement('td'); td.textContent = text; tr.appendChild(td);
				}
				const actions = document.createElement('td');
				const go = document.createElement('button');
				go.textContent = 'Go to';
				go.title = 'Move next to ' + row.username;
				go.onclick = () => { if (this.network.teleportToPlayer(row.uid)) this.hideMenu(); };
				actions.appendChild(go);
				tr.appendChild(actions);
				tbody.appendChild(tr);
			}
		};
		render();
		if (this.playersTimer !== null) window.clearInterval(this.playersTimer);
		this.playersTimer = window.setInterval(() => {
			if (this.screen !== 'players' || !this.visible) { window.clearInterval(this.playersTimer); this.playersTimer = null; return; }
			render();
		}, 1000);

		this.addButton('Back', () => this.showMainMenu());
	}

	public hideMenu(): void
	{
		this.visible = false;
		document.body.classList.remove('menu-open');
		this.root.style.display = 'none';
		this.inputManagerResetControls();
		if (document.pointerLockElement !== null) document.exitPointerLock();
	}

	public showMenu(): void
	{
		this.visible = true;
		this.showMainMenu();
	}

	public toggleMenu(): void
	{
		if (this.visible) this.hideMenu(); else this.showMenu();
	}

	private inputManagerResetControls(): void
	{
		this.world.inputManager?.resetReceiverControls();
	}

	// ------------------------------------------------------------------
	// Game start
	// ------------------------------------------------------------------

	private startSingleplayer(): void
	{
		this.network.leaveLobby();
		this.hideMenu();
		this.world.setTimeScale(1);
		this.world.console?.addMessage('Singleplayer. Shift + H opens the main menu.');
	}

	private startMultiplayer(): void
	{
		this.hideMenu();
		this.world.setTimeScale(1);
		this.world.launchScenario('default');
		this.network.listenChat();
	}

	// ------------------------------------------------------------------
	// Settings wiring
	// ------------------------------------------------------------------

	private buildSettings(): void
	{
		this.settings = [
			// Display
			{ key: 'UI_Transparency', label: 'UI Transparency', section: 'Display', min: 0, max: 75, step: 1, handler: () => this.applyTransparency() },
			{
				key: 'Light_Leak_Fix', label: 'Light Leak Fix', section: 'Display',
				options: [{ label: 'OFF', value: 0 }, { label: 'MEDIUM', value: 1 }, { label: 'HIGH', value: 2 }],
				handler: (v) => this.world.setLightLeakFix(v)
			},
			{ key: 'Render_Scale', label: 'Render Scale', section: 'Display', min: 0.5, max: 1, step: 0.05, handler: (v) => this.world.setRenderScale(v) },
			{ key: 'Low_Power_Mode', label: 'Low Power Mode', section: 'Display', handler: (v) => { this.world.setLowPowerMode(v); this.showSettings(); } },
			{ key: 'FXAA', label: 'FXAA', section: 'Display' },
			{ key: 'VSync', label: 'V-Sync', section: 'Display' },
			{ key: 'Bloom', label: 'Bloom', section: 'Display' },
			{ key: 'Bloom_Strength', label: 'Bloom Strength', section: 'Display', min: 0, max: 0.45, step: 0.01 },
			{ key: 'Shadows', label: 'Shadows', section: 'Display', handler: (v) => this.world.setShadowsEnabled(v) },
			{ key: 'Shadow_Map_Size', label: 'Shadow Map Size', section: 'Display', min: 512, max: 12288, step: 512, handler: (v) => this.world.setShadowMapSize(v) },
			{ key: 'Shadow_Bias', label: 'Shadow Bias', section: 'Display', min: -0.001, max: 0.001, step: 0.00001, handler: (v) => this.world.setShadowBias(v) },
			{ key: 'Shadow_Normal_Bias', label: 'Shadow Normal Bias', section: 'Display', min: 0, max: 0.1, step: 0.001, handler: (v) => this.world.setShadowNormalBias(v) },
			{ key: 'Shadow_Radius', label: 'Shadow Radius', section: 'Display', min: 0, max: 8, step: 0.1, handler: (v) => this.world.setShadowRadius(v) },
			{ key: 'Shadow_Distance', label: 'Shadow Distance', section: 'Display', min: 50, max: 600, step: 1, handler: (v) => this.world.setShadowDistance(v) },
			{ key: 'Shadow_Light_Intensity', label: 'Shadow Light Intensity', section: 'Display', min: 0, max: 5, step: 0.1, handler: (v) => this.world.setShadowLightIntensity(v) },
			{ key: 'Day_Night_Cycle', label: 'Day / Night', section: 'Display' },

			// Controls
			{ key: 'Pointer_Lock', label: 'Pointer Lock', section: 'Controls', handler: (v) => this.world.inputManager?.setPointerLock(v) },
			{ key: 'Mouse_Sensitivity', label: 'Mouse Sensitivity', section: 'Controls', min: 0, max: 1, step: 0.01, handler: (v) => this.world.cameraOperator?.setSensitivity(v, v * 0.8) },
			{ key: 'Controller_Enabled', label: 'Xbox / Gamepad Controller', section: 'Controls' },
			{ key: 'Controller_Deadzone', label: 'Controller Deadzone', section: 'Controls', min: 0, max: 0.45, step: 0.01 },
			{ key: 'Controller_Sensitivity', label: 'Controller Sensitivity', section: 'Controls', min: 0.1, max: 3, step: 0.05 },
			{ key: 'Controller_Camera_Sensitivity', label: 'Controller Camera Sensitivity', section: 'Controls', min: 0.1, max: 8, step: 0.1 },
			{ key: 'Controller_Invert_Y', label: 'Controller Invert Y', section: 'Controls' },

			// World
			{ key: 'Time_Scale', label: 'Time Scale', section: 'World', min: 0, max: 1, step: 0.01, handler: (v) => this.world.setTimeScale(v) },
			{ key: 'Object_LOD', label: 'Object LOD', section: 'World' },
			{ key: 'Object_Render_Distance', label: 'Object Render Distance', section: 'World', min: 50, max: 1000, step: 10 },
			{ key: 'Shadow_LOD', label: 'Shadow LOD', section: 'World' },
			{ key: 'Shadow_LOD_Distance', label: 'Shadow LOD Distance', section: 'World', min: 20, max: 500, step: 10 },
			{ key: 'Player_Vehicle_Collisions', label: 'Player / Vehicle Collisions', section: 'World', handler: (v) => this.world.applyPlayerVehicleCollisions(v) },

			// Multiplayer
			{ key: 'Name_Tags', label: 'Player Name Tags', section: 'Multiplayer' },

			// Chat
			{ key: 'Chat_Enabled', label: 'Chat', section: 'Chat' },
			{ key: 'Chat_Proximity_Radius', label: 'Chat Proximity Radius', section: 'Chat', min: 5, max: 150, step: 1 },

			// Voice
			{ key: 'Voice_Enabled', label: 'Voice Chat', section: 'Voice' },
			{ key: 'Push_To_Talk', label: 'Push to Talk', section: 'Voice', handler: (v) => this.network.voice.setPushToTalk(v) },
			{ key: 'Voice_Mode', label: 'Voice Mode', section: 'Voice', min: 0, max: 1, step: 1, handler: (v) => this.network.voice.setMode(v === 0 ? 'proximity' : 'full') },
			{ key: 'Voice_Proximity_Radius', label: 'Voice Proximity Radius', section: 'Voice', min: 5, max: 150, step: 1 },
			{ key: 'Voice_Volume', label: 'Voice Volume', section: 'Voice', min: 0, max: 1, step: 0.01 },

			// Debug
			{ key: 'Debug_Physics', label: 'Debug Physics', section: 'Debug', handler: (v) => this.world.setDebugPhysics(v) },
			{ key: 'Debug_FPS', label: 'Debug FPS', section: 'Debug', handler: (v) => this.world.setDebugFPS(v) },
		];
	}

	private changeSetting(setting: SettingRow, value: any): void
	{
		this.world.params[setting.key] = value;
		if (setting.handler !== undefined) setting.handler(value);
		if (setting.key === 'Voice_Enabled' && !value) this.network.voice.stop();
		if (setting.key === 'Voice_Enabled' && value && this.network.inMultiplayer) this.network.voice.start();
		this.world.gui?.save();
		this.applyTransparency();
		this.applyChatVisibility();
	}

	public toggleChat(): void
	{
		this.chatHidden = !this.chatHidden;
		this.applyChatVisibility();
	}

	public applyChatVisibility(): void
	{
		document.body.classList.toggle('chat-disabled', this.world.params.Chat_Enabled === false);
		document.body.classList.toggle('chat-hidden', this.chatHidden);
	}

	public applyTransparency(): void
	{
		const amount = Math.max(0, Math.min(75, Number(this.world.params.UI_Transparency) || 0));
		const uiAlpha = 1 - amount / 100;
		const raceAlpha = 1 - Math.max(50, amount) / 100;
		document.documentElement.style.setProperty('--ui-alpha', String(uiAlpha));
		document.documentElement.style.setProperty('--race-alpha', String(raceAlpha));
	}

	// ------------------------------------------------------------------
	// Chat
	// ------------------------------------------------------------------

	private buildChat(): void
	{
		this.chat = document.createElement('div');
		this.chat.id = 'chat-panel';
		this.chat.className = 'chat-panel';

		const header = document.createElement('div');
		header.className = 'chat-header';
		header.textContent = 'Chat';
		this.chat.appendChild(header);

		const tabs = document.createElement('div');
		tabs.className = 'chat-tabs';
		const globalBtn = document.createElement('button');
		globalBtn.textContent = 'Global';
		const proxBtn = document.createElement('button');
		proxBtn.textContent = 'Proximity';
		globalBtn.onclick = () => { this.channel = 'global'; globalBtn.className = 'active'; proxBtn.className = ''; };
		proxBtn.onclick = () => { this.channel = 'proximity'; proxBtn.className = 'active'; globalBtn.className = ''; };
		globalBtn.className = 'active';
		tabs.appendChild(globalBtn);
		tabs.appendChild(proxBtn);
		this.chat.appendChild(tabs);

		this.chatLog = document.createElement('div');
		this.chatLog.className = 'chat-log';
		this.chat.appendChild(this.chatLog);

		const row = document.createElement('div');
		row.className = 'chat-row';
		this.chatInput = document.createElement('input');
		this.chatInput.type = 'text';
		this.chatInput.placeholder = 'Message';
		this.chatInput.onkeydown = (event: KeyboardEvent) => {
			if (event.code === 'Enter') this.sendChat();
		};
		const send = document.createElement('button');
		send.textContent = 'Send';
		send.onclick = () => this.sendChat();
		row.appendChild(this.chatInput);
		row.appendChild(send);

		const clear = document.createElement('button');
		clear.textContent = 'Clear';
		clear.onclick = () => this.clearChat();
		row.appendChild(clear);
		this.chat.appendChild(row);

		const pushTalk = document.createElement('button');
		pushTalk.id = 'push-to-talk';
		pushTalk.className = 'push-to-talk';
		pushTalk.textContent = 'Push to Talk';
		pushTalk.title = 'Hold to talk when Push to Talk is enabled';
		const startTalking = (event: Event) => {
			event.preventDefault(); event.stopPropagation();
			this.network.voice.startTalking();
		};
		const stopTalking = (event: Event) => {
			event.preventDefault(); event.stopPropagation();
			this.network.voice.stopTalking();
		};
		pushTalk.addEventListener('mousedown', startTalking);
		pushTalk.addEventListener('mouseup', stopTalking);
		pushTalk.addEventListener('mouseleave', stopTalking);
		pushTalk.addEventListener('touchstart', startTalking);
		pushTalk.addEventListener('touchend', stopTalking);
		pushTalk.addEventListener('touchcancel', stopTalking);
		this.chat.appendChild(pushTalk);

		document.body.appendChild(this.chat);
	}

	private sendChat(): void
	{
		const radius = Number(this.world.params.Chat_Proximity_Radius) || 35;
		this.network.sendChat(this.chatInput.value, this.channel, radius);
		this.chatInput.value = '';
	}

	private clearChat(): void
	{
		this.chatLog.innerHTML = '';
		this.world.console?.clear();
	}

	private appendChat(msg: any): void
	{
		if (this.world.params.Chat_Enabled === false) return;

		if (msg.channel === 'proximity')
		{
			const pos = msg.position;
			if (!Array.isArray(pos)) return;
			const radius = Number(this.world.params.Chat_Proximity_Radius) || 35;
			const c = this.world.camera.position;
			const dx = pos[0] - c.x, dy = pos[1] - c.y, dz = pos[2] - c.z;
			if (Math.sqrt(dx * dx + dy * dy + dz * dz) > radius) return;
		}

		const line = document.createElement('div');
		line.className = 'chat-line';
		line.textContent = '[' + (msg.channel === 'proximity' ? 'near' : 'all') + '] ' + msg.username + ': ' + msg.text;
		this.chatLog.appendChild(line);
		while (this.chatLog.childElementCount > 40) this.chatLog.removeChild(this.chatLog.firstChild);
		this.chatLog.scrollTop = this.chatLog.scrollHeight;
	}

	// ------------------------------------------------------------------
	// Admin rows
	// ------------------------------------------------------------------

	private refreshAdminRows(): void
	{
		const tbody = this.content.querySelector('.admin-rows') as HTMLElement;
		if (tbody === null) return;

		this.network.getAdminData().then((rows: AdminUserRow[]) => {
			tbody.innerHTML = '';
			for (const row of rows)
			{
				const tr = document.createElement('tr');
				for (const text of [row.username, row.online ? 'online' : 'offline', row.lobby, row.banned ? 'banned' : '—'])
				{
					const td = document.createElement('td');
					td.textContent = text;
					tr.appendChild(td);
				}
				const actions = document.createElement('td');
				const kick = document.createElement('button');
				kick.textContent = 'Kick';
				kick.onclick = () => this.network.kick(row.uid);
				const ban = document.createElement('button');
				ban.textContent = 'Ban';
				ban.onclick = () => this.network.ban(row.uid);
				actions.appendChild(kick);
				actions.appendChild(ban);
				tr.appendChild(actions);
				tbody.appendChild(tr);
			}
		});
	}

	// ------------------------------------------------------------------
	// Small DOM helpers
	// ------------------------------------------------------------------

	private clear(): void
	{
		this.content.innerHTML = '';
	}

	private addTitle(text: string): void
	{
		const title = document.createElement('div');
		title.className = 'menu-title';
		title.textContent = text;
		this.content.appendChild(title);
	}

	private addSection(text: string): void
	{
		const section = document.createElement('div');
		section.className = 'menu-section';
		section.textContent = text;
		this.content.appendChild(section);
	}

	private addNote(text: string): void
	{
		const note = document.createElement('div');
		note.className = 'menu-note';
		note.textContent = text;
		this.content.appendChild(note);
	}

	private addButton(label: string, onClick: () => void, primary: boolean = false): HTMLButtonElement
	{
		const button = document.createElement('button');
		button.className = 'menu-button' + (primary ? ' primary' : '');
		button.textContent = label;
		button.onclick = onClick;
		this.content.appendChild(button);
		return button;
	}

	private addSelect(label: string, value: any, options: SettingOption[], onChange: (v: any) => void): void
	{
		const row = document.createElement('label');
		row.className = 'menu-setting';
		const span = document.createElement('span');
		span.textContent = label;
		const select = document.createElement('select');
		select.className = 'menu-select';
		for (const option of options)
		{
			const item = document.createElement('option');
			item.value = String(option.value);
			item.textContent = option.label;
			select.appendChild(item);
		}
		select.value = String(value);
		select.onchange = () => {
			const raw = select.value;
			const match = options.find((o) => String(o.value) === raw);
			onChange(match !== undefined ? match.value : value);
		};
		row.appendChild(span);
		row.appendChild(select);
		this.content.appendChild(row);
	}

	private addCheckbox(label: string, value: boolean, onChange: (v: boolean) => void): void
	{
		const row = document.createElement('label');
		row.className = 'menu-setting';
		const input = document.createElement('input');
		input.type = 'checkbox';
		input.checked = value;
		input.onchange = () => onChange(input.checked);
		const span = document.createElement('span');
		span.textContent = label;
		row.appendChild(input);
		row.appendChild(span);
		this.content.appendChild(row);
	}

	private addSlider(label: string, value: number, min: number, max: number, step: number, onChange: (v: number) => void): void
	{
		const row = document.createElement('label');
		row.className = 'menu-setting';
		const span = document.createElement('span');
		span.textContent = label + ': ' + value;
		const input = document.createElement('input');
		input.type = 'range';
		input.min = String(min);
		input.max = String(max);
		input.step = String(step);
		input.value = String(value);
		input.oninput = () => {
			const v = Number(input.value);
			span.textContent = label + ': ' + v;
			onChange(v);
		};
		row.appendChild(span);
		row.appendChild(input);
		this.content.appendChild(row);
	}

	private addInput(label: string, password: boolean = false): HTMLInputElement
	{
		const row = document.createElement('label');
		row.className = 'menu-setting';
		const span = document.createElement('span');
		span.textContent = label;
		const input = document.createElement('input');
		input.type = password ? 'password' : 'text';
		row.appendChild(span);
		row.appendChild(input);
		this.content.appendChild(row);
		return input;
	}

	private refreshStatus(): void
	{
		const who = this.network.isSignedIn() ? this.network.username : 'guest';
		const lobby = this.network.lobby || 'none';
		this.status.textContent = who + ' · ' + lobby + (this.network.isAdmin ? ' · admin' : '');
	}

	private setStatus(message: string): void
	{
		this.status.textContent = message;
	}
}
