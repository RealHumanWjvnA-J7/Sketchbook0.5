import { World } from '../world/World';
import { NetworkManager, LOBBY_NAMES, AdminUserRow, MULTIPLAYER_SCENARIOS } from '../net/NetworkManager';
import { ChatChannel } from '../net/types';
import { PAD_BUTTONS } from '../core/GamepadLayout';
import { mapName, mapNote } from './MapInfo';

// GamepadManager reads `screen`, clicks the button labelled "Back", and focuses `.primary` first.
type Screen = 'main' | 'play' | 'settings' | 'account' | 'admin' | 'lobbies' | 'controller' | 'players';
type SettingsTab = 'graphics' | 'controls' | 'online' | 'advanced';

const SETTINGS_TABS: { id: SettingsTab, label: string }[] = [
	{ id: 'graphics', label: 'Graphics' },
	{ id: 'controls', label: 'Controls' },
	{ id: 'online', label: 'Online' },
	{ id: 'advanced', label: 'Advanced' },
];

interface SettingOption
{
	label: string;
	value: any;
}

interface SettingRow
{
	tab: SettingsTab;
	group: string;
	label: string;
	/** A world.params key. Rows without one are buttons (see `action`). */
	key?: string;
	hint?: string;
	min?: number;
	max?: number;
	step?: number;
	options?: SettingOption[];
	format?: (value: number) => string;
	handler?: (value: any) => void;
	action?: () => void;
}

const percent = (v: number) => Math.round(v * 100) + '%';
const metres = (v: number) => Math.round(v) + ' m';
const factor = (v: number) => (Math.round(v * 100) / 100) + '×';

export function lobbyLabel(lobby: string): string
{
	return lobby === null || lobby === undefined ? '' : lobby.replace(/^Lobby(\d+)$/, 'Lobby $1');
}

export class MenuManager
{
	public world: World;
	public network: NetworkManager;
	public visible: boolean = true;
	public screen: Screen = 'main';
	public chatHidden: boolean = false;
	/** Set once the player has left the first menu, so Esc can go back to the game. */
	public started: boolean = false;

	private root: HTMLElement;
	private panel: HTMLElement;
	private scroll: HTMLElement;
	private content: HTMLElement;
	private notice: HTMLElement;
	private footer: HTMLElement;
	private noticeTimer: number = null;
	private backAction: () => void = null;
	private nameDetail: HTMLElement = null;

	private chat: HTMLElement;
	private chatLog: HTMLElement;
	private chatInput: HTMLInputElement;
	private channel: ChatChannel = 'global';
	private adminTimer: number = null;
	private playersTimer: number = null;

	private settings: SettingRow[] = [];
	private settingsTab: SettingsTab = 'graphics';
	private controllerListening: boolean = false;

	constructor(world: World, network: NetworkManager)
	{
		this.world = world;
		this.network = network;

		this.root = document.createElement('div');
		this.root.id = 'menu-root';
		this.root.className = 'menu-root';

		this.panel = document.createElement('div');
		this.panel.className = 'menu-panel';

		this.scroll = document.createElement('div');
		this.scroll.className = 'menu-scroll';

		const logo = document.createElement('div');
		logo.className = 'menu-logo';
		logo.textContent = 'Sketchbook';
		this.scroll.appendChild(logo);

		this.notice = document.createElement('div');
		this.notice.className = 'menu-notice';
		this.notice.setAttribute('role', 'status');
		this.scroll.appendChild(this.notice);

		this.content = document.createElement('div');
		this.content.className = 'menu-content';
		this.scroll.appendChild(this.content);

		this.footer = document.createElement('div');
		this.footer.className = 'menu-footer';

		this.panel.appendChild(this.scroll);
		this.panel.appendChild(this.footer);
		this.root.appendChild(this.panel);
		document.body.appendChild(this.root);

		this.buildChat();
		this.buildSettings();

		network.onAuthChanged.push(() => this.refreshName());
		network.onLobbiesChanged.push(() => { if (this.screen === 'lobbies' && this.visible) this.showLobbies(); });
		network.onChatMessage.push((msg) => this.appendChat(msg));
		network.onChatCleared.push(() => this.clearChat());
		network.onNotice.push((msg) => this.setStatus(msg));

		document.addEventListener('keydown', (event: KeyboardEvent) => this.onKeyDown(event));
		// Lobby joins, kicks and setting changes all land here within a second.
		window.setInterval(() => this.applyChatVisibility(), 1000);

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
		this.root.style.display = 'flex';
		this.beginScreen('main', null, null);

		const online = this.network.inMultiplayer;
		const list = this.addList('menu-list-main');
		if (this.started) this.addItem(list, 'Resume', () => this.hideMenu(), { primary: true });
		else this.addItem(list, 'Play', () => this.startSingleplayer(), { primary: true });

		if (online) this.addItem(list, 'Players', () => this.showPlayers(), { detail: String(this.network.getRemotePlayerList().length + 1) + ' in ' + lobbyLabel(this.network.lobby) });
		else this.addItem(list, 'Play online', () => this.showLobbies());

		this.addItem(list, 'Maps', () => this.showMaps());
		this.addItem(list, 'Settings', () => this.showSettings());
		const name = this.addItem(list, 'Your name', () => this.showAccount(), { detail: this.network.isSignedIn() ? this.network.username : 'Not set' });
		this.nameDetail = name.querySelector('.menu-item-detail');
		if (this.network.isAdmin) this.addItem(list, 'Admin', () => this.showAdmin());
		if (online)
		{
			this.addItem(list, 'Leave ' + lobbyLabel(this.network.lobby), () => {
				const lobby = this.network.lobby;
				this.network.leaveLobby();
				this.world.console?.addMessage('You left ' + lobbyLabel(lobby) + '.');
				this.applyChatVisibility();
				this.showMainMenu();
			});
		}

		this.renderFooter();
	}

	/** Kept for older callers: "Play" now starts straight away, maps have their own screen. */
	public showPlayMenu(): void
	{
		this.showMaps();
	}

	public showMaps(): void
	{
		this.beginScreen('play', 'Maps', () => this.showMainMenu());
		const online = this.network.inMultiplayer;
		if (online) this.addIntro('Races are solo only. Everyone in the lobby can see you on the other maps.');

		const current = this.world.currentScenarioID;
		const maps = this.world.scenarios.filter((s) => !s.invisible);
		const groups: [string, (id: string) => boolean][] = [
			['Explore', (id) => !/race|stunt/.test(id)],
			['Stunts', (id) => /stunt/.test(id)],
			['Races', (id) => /race/.test(id)],
		];
		for (const [label, test] of groups)
		{
			const inGroup = maps.filter((s) => test(s.id));
			if (inGroup.length === 0) continue;
			this.addGroupLabel(label);
			const list = this.addList('menu-list-maps');
			for (const scenario of inGroup)
			{
				const allowed = !online || MULTIPLAYER_SCENARIOS.indexOf(scenario.id) !== -1;
				const name = mapName(scenario.id, scenario.name);
				const note = mapNote(scenario.id, scenario.descriptionContent);
				const item = this.addItem(list, name, () => this.launchMap(scenario.id), {
					note: allowed ? note : 'Solo only',
					tag: scenario.id === current ? 'Playing now' : undefined,
				});
				item.disabled = !allowed;
			}
		}
		this.renderFooter();
	}

	public showLobbies(): void
	{
		this.beginScreen('lobbies', 'Play online', () => this.showMainMenu());

		if (!this.network.enabled)
		{
			this.addIntro('Online play isn\'t reachable right now. Solo play still works.');
		}
		else if (!this.network.isSignedIn())
		{
			this.addIntro('Pick a name first. Other players see it above your character and in chat.');
			const list = this.addList('menu-list-maps');
			this.addItem(list, 'Choose a name', () => this.showAccount(), { primary: true });
		}
		else
		{
			this.addIntro('Join a lobby to drive around with other players. You start on the free roam map.');
		}

		const counts = this.network.getLobbyCounts();
		let busiest = LOBBY_NAMES[0];
		for (const lobby of LOBBY_NAMES) if ((counts[lobby] || 0) > (counts[busiest] || 0)) busiest = lobby;

		const list = this.addList('menu-list-maps');
		for (const lobby of LOBBY_NAMES)
		{
			const count = counts[lobby] || 0;
			this.addItem(list, lobbyLabel(lobby), () => {
				if (!this.network.isSignedIn())
				{
					this.setStatus('Choose a name before joining ' + lobbyLabel(lobby) + '.');
					this.showAccount();
					return;
				}
				this.network.joinLobby(lobby);
				this.startMultiplayer();
			}, { detail: count === 0 ? 'Empty' : count === 1 ? '1 player' : count + ' players', primary: this.network.isSignedIn() && lobby === busiest });
		}
		this.renderFooter();
	}

	public showSettings(tab?: SettingsTab): void
	{
		if (tab !== undefined) this.settingsTab = tab;
		const active = document.activeElement as HTMLElement;
		const keepTabFocus = active !== null && active !== undefined && active.classList !== undefined && active.classList.contains('menu-tab');

		this.beginScreen('settings', 'Settings', () => this.showMainMenu());

		const tabs = document.createElement('div');
		tabs.className = 'menu-tabs';
		tabs.setAttribute('role', 'tablist');
		for (const entry of SETTINGS_TABS)
		{
			const button = document.createElement('button');
			button.type = 'button';
			button.className = 'menu-tab';
			button.setAttribute('role', 'tab');
			button.setAttribute('aria-selected', String(entry.id === this.settingsTab));
			button.dataset.tab = entry.id;
			button.textContent = entry.label;
			button.onclick = () => { if (this.settingsTab !== entry.id) this.showSettings(entry.id); };
			tabs.appendChild(button);
		}
		this.content.appendChild(tabs);

		let group = '';
		for (const setting of this.settings)
		{
			if (setting.tab !== this.settingsTab) continue;
			if (setting.group !== group)
			{
				group = setting.group;
				this.addGroupLabel(group);
			}
			this.addSettingRow(setting);
		}

		if (keepTabFocus)
		{
			const selected = tabs.querySelector('[aria-selected="true"]') as HTMLElement;
			if (selected !== null) selected.focus();
		}
		this.renderFooter();
	}

	/**
	 * Live controller test + guided setup. The setup asks for each control in turn and stores
	 * the result for that controller, for pads the browser doesn't map as standard.
	 */
	public showController(): void
	{
		const gamepads = this.world.inputManager?.gamepadManager;
		this.beginScreen('controller', 'Controller', () => { gamepads?.cancelSetup(); this.showSettings('controls'); });
		if (gamepads === undefined) { this.addIntro('Controller support isn\'t available in this browser.'); this.renderFooter(); return; }

		if (!this.controllerListening)
		{
			this.controllerListening = true;
			gamepads.onSetupChanged.push(() => { if (this.screen === 'controller') this.renderController(); });
		}

		const info = document.createElement('dl');
		info.className = 'controller-info';
		this.content.appendChild(info);

		const prompt = document.createElement('div');
		prompt.className = 'controller-prompt';
		prompt.setAttribute('role', 'status');
		this.content.appendChild(prompt);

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
			label.textContent = stick === 'L' ? 'Left stick' : 'Right stick';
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

		this.addIntro('Here A, B, X, Y and the bumpers only light up their boxes. Move with the D-pad, press Menu to choose and View to go back.');

		const list = this.addList('menu-list-maps');
		this.addItem(list, 'Set up the controller', () => { gamepads.startSetup(); this.renderController(); }, { primary: true, note: 'Press each button when asked.' }).dataset.role = 'setup-start';
		this.addItem(list, 'Skip this button', () => gamepads.skipSetupStep()).dataset.role = 'setup-skip';
		this.addItem(list, 'Stop the setup', () => gamepads.cancelSetup()).dataset.role = 'setup-cancel';
		this.addItem(list, 'Go back to the automatic layout', () => { gamepads.resetLayout(); this.renderController(); }).dataset.role = 'setup-reset';

		const raw = document.createElement('div');
		raw.className = 'controller-raw';
		this.content.appendChild(raw);

		this.renderController();
		this.renderFooter();
		const tick = () =>
		{
			if (this.screen !== 'controller' || !this.visible) return;
			this.renderControllerLive();
			window.requestAnimationFrame(tick);
		};
		window.requestAnimationFrame(tick);
	}

	private renderController(): void
	{
		const gamepads = this.world.inputManager?.gamepadManager;
		if (gamepads === undefined) return;
		const setup = gamepads.getSetupState();
		const prompt = this.content.querySelector('.controller-prompt') as HTMLElement;
		if (prompt !== null)
		{
			prompt.textContent = setup.active
				? 'Step ' + setup.step + ' of ' + setup.total + ': ' + setup.prompt + (setup.message ? '. ' + setup.message : '')
				: (setup.message || 'Press buttons and move the sticks to check them. If one lights up the wrong box, or none, run the setup.');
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
			const text = 'No controller found. Plug it in or pair it, then press any button: browsers only show a controller after a button press.';
			if (info.textContent !== text) info.textContent = text;
			raw.textContent = '';
			return;
		}
		const rows: [string, string][] = [['Controller', status.id], ['Layout', status.layoutName], ['Browser mapping', status.mapping || 'non-standard']];
		const signature = rows.map((r) => r.join(':')).join('|');
		if (info.dataset.signature !== signature)
		{
			info.dataset.signature = signature;
			info.innerHTML = '';
			for (const [term, value] of rows)
			{
				const dt = document.createElement('dt'); dt.textContent = term;
				const dd = document.createElement('dd'); dd.textContent = value;
				info.appendChild(dt); info.appendChild(dd);
			}
		}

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
		const axes = status.rawAxes.map((v, i) => i + ': ' + (v >= 0 ? '+' : '') + v.toFixed(2));
		raw.textContent = 'Raw buttons held: ' + (pressed.length > 0 ? pressed.join(', ') : 'none') + '\nRaw axes: ' + axes.join(',  ');
	}

	public showAccount(): void
	{
		this.beginScreen('account', 'Your name', () => this.showMainMenu());
		this.addIntro('Other players see this name above your character and in chat.');

		const field = document.createElement('label');
		field.className = 'menu-field';
		const caption = document.createElement('span');
		caption.textContent = 'Name';
		const input = document.createElement('input');
		input.type = 'text';
		input.className = 'menu-input';
		input.maxLength = 24;
		input.autocomplete = 'off';
		input.spellcheck = false;
		input.value = this.network.username;
		const save = () => {
			this.network.setUserName(input.value)
				.then(() => { this.setStatus('Saved. You play as ' + this.network.username + '.'); this.showAccount(); })
				.catch((e) => this.setStatus(e.message));
		};
		input.onkeydown = (event: KeyboardEvent) => { if (event.code === 'Enter' || event.code === 'NumpadEnter') { event.preventDefault(); save(); } };
		field.appendChild(caption);
		field.appendChild(input);
		this.content.appendChild(field);

		const list = this.addList('menu-list-maps');
		this.addItem(list, 'Save name', save, { primary: true });
		if (this.network.isSignedIn())
		{
			this.addItem(list, 'Forget my name', () => {
				this.network.logOut().then(() => { this.setStatus('Name cleared. Solo play still works.'); this.showAccount(); }).catch((e) => this.setStatus(e.message));
			}, { note: 'Also leaves your lobby.' });
		}
		if (!this.network.enabled) this.addIntro('Online play isn\'t reachable right now, so the name is only stored on this device.');
		this.renderFooter();
	}

	public showAdmin(): void
	{
		if (!this.network.isAdmin)
		{
			this.setStatus('Only admins can open that.');
			this.showMainMenu();
			return;
		}

		const leave = () => {
			if (this.adminTimer !== null) { window.clearInterval(this.adminTimer); this.adminTimer = null; }
			this.showMainMenu();
		};
		this.beginScreen('admin', 'Admin', leave);
		this.addIntro('Everyone who has played recently. Updates every 5 seconds.');

		const tableWrap = document.createElement('div');
		tableWrap.className = 'menu-table-wrap';
		const table = document.createElement('table');
		table.className = 'menu-table';
		table.innerHTML = '<thead><tr><th>Player</th><th>Status</th><th>Lobby</th><th></th></tr></thead>';
		const tbody = document.createElement('tbody');
		tbody.className = 'admin-rows';
		table.appendChild(tbody);
		tableWrap.appendChild(table);
		this.content.appendChild(tableWrap);

		this.refreshAdminRows();
		if (this.adminTimer !== null) window.clearInterval(this.adminTimer);
		this.adminTimer = window.setInterval(() => { if (this.screen === 'admin') this.refreshAdminRows(); }, 5000);
		this.renderFooter();
	}

	/** Who's in the lobby, how far away, and a way to meet up. */
	public showPlayers(): void
	{
		if (!this.network.inMultiplayer) { this.showMainMenu(); return; }
		this.beginScreen('players', 'Players in ' + lobbyLabel(this.network.lobby), () => this.showMainMenu());
		const summary = document.createElement('p');
		summary.className = 'menu-intro players-summary';
		this.content.appendChild(summary);

		const tableWrap = document.createElement('div');
		tableWrap.className = 'menu-table-wrap';
		const table = document.createElement('table');
		table.className = 'menu-table';
		table.innerHTML = '<thead><tr><th>Player</th><th>Distance</th><th>Doing</th><th></th></tr></thead>';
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
			summary.textContent = 'You are ' + this.network.username + '. ' + (rows.length === 0 ? 'Nobody else is here yet.' : (rows.length + 1) + ' players here.') + (ping > 0 ? ' Ping ' + Math.round(ping) + ' ms.' : '');
			const focused = document.activeElement as HTMLElement;
			const focusedUid = focused !== null && focused.dataset !== undefined ? focused.dataset.uid : undefined;
			tbody.innerHTML = '';
			for (const row of rows)
			{
				const tr = document.createElement('tr');
				for (const text of [row.username, row.distance < 1000 ? Math.round(row.distance) + ' m' : (row.distance / 1000).toFixed(1) + ' km', row.inVehicle ? 'Driving' : 'On foot'])
				{
					const td = document.createElement('td'); td.textContent = text; tr.appendChild(td);
				}
				const actions = document.createElement('td');
				const go = document.createElement('button');
				go.type = 'button';
				go.textContent = 'Go to';
				go.title = 'Move next to ' + row.username;
				go.dataset.uid = row.uid;
				go.onclick = () => { if (this.network.teleportToPlayer(row.uid)) this.hideMenu(); };
				actions.appendChild(go);
				tr.appendChild(actions);
				tbody.appendChild(tr);
				if (focusedUid === row.uid) go.focus();
			}
		};
		render();
		if (this.playersTimer !== null) window.clearInterval(this.playersTimer);
		this.playersTimer = window.setInterval(() => {
			if (this.screen !== 'players' || !this.visible) { window.clearInterval(this.playersTimer); this.playersTimer = null; return; }
			render();
		}, 1000);
		this.renderFooter();
	}

	public hideMenu(): void
	{
		this.visible = false;
		document.body.classList.remove('menu-open');
		this.root.style.display = 'none';
		this.inputManagerResetControls();
		if (document.pointerLockElement !== null) document.exitPointerLock();
		if (!this.started)
		{
			// The world is paused under the first menu; leaving it any way starts the game.
			this.started = true;
			this.world.setTimeScale(1);
		}
		this.applyChatVisibility();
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

	/** Esc: back one screen, or out of the menu; opens it in game. Enter: chat (online). */
	private onKeyDown(event: KeyboardEvent): void
	{
		if (event.repeat) return;
		const target = event.target as HTMLElement;
		const typing = target !== null && target !== undefined && (target.tagName === 'TEXTAREA' || (target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'text'));

		if (event.code === 'Escape')
		{
			// The car spawner and pop-ups use Esc themselves.
			if (event.defaultPrevented || (this.world.carSpawner !== undefined && this.world.carSpawner.active)) return;
			if (document.querySelector('.swal2-container') !== null) return;
			event.preventDefault();
			if (typing) { target.blur(); return; }
			if (!this.visible) { this.showMenu(); return; }
			if (this.screen !== 'main') { if (this.backAction !== null) this.backAction(); }
			else if (this.started) this.hideMenu();
		}
		else if ((event.code === 'Enter' || event.code === 'NumpadEnter') && !typing && !this.visible && this.chatAvailable())
		{
			event.preventDefault();
			this.chatInput.focus();
		}
	}

	// ------------------------------------------------------------------
	// Game start
	// ------------------------------------------------------------------

	private startSingleplayer(): void
	{
		this.network.leaveLobby();
		this.hideMenu();
		this.world.setTimeScale(1);
		this.world.console?.addMessage('Esc opens the menu.');
	}

	private startMultiplayer(): void
	{
		this.hideMenu();
		this.world.setTimeScale(1);
		this.world.launchScenario('default');
		this.network.listenChat();
		this.applyChatVisibility();
	}

	private launchMap(id: string): void
	{
		if (this.network.inMultiplayer && MULTIPLAYER_SCENARIOS.indexOf(id) === -1)
		{
			this.setStatus('That map is solo only. Leave the lobby to play it.');
			return;
		}
		this.hideMenu();
		this.world.launchScenario(id);
	}

	// ------------------------------------------------------------------
	// Settings
	// ------------------------------------------------------------------

	private buildSettings(): void
	{
		const w = this.world;
		this.settings = [
			// Graphics
			{ tab: 'graphics', group: 'Performance', key: 'Low_Power_Mode', label: 'Low power mode', hint: 'Lower resolution and simpler effects for laptops and Chromebooks.', handler: (v) => { w.setLowPowerMode(v); this.showSettings(); } },
			{ tab: 'graphics', group: 'Performance', key: 'Dynamic_Resolution', label: 'Dynamic resolution', hint: 'Lowers the resolution for a moment when the frame rate drops.', handler: () => w.updateDynamicResolution(0) },
			{ tab: 'graphics', group: 'Performance', key: 'Render_Scale', label: 'Resolution', min: 0.5, max: 1, step: 0.05, format: percent, handler: (v) => w.setRenderScale(v) },
			{ tab: 'graphics', group: 'Performance', key: 'Object_Render_Distance', label: 'Draw distance', min: 50, max: 1000, step: 10, format: metres },
			{ tab: 'graphics', group: 'Performance', key: 'Object_LOD', label: 'Simplify far-away objects' },
			{ tab: 'graphics', group: 'Performance', key: 'VSync', label: 'V-sync', hint: 'Matches the frame rate to your screen.' },
			{ tab: 'graphics', group: 'Image', key: 'FXAA', label: 'Smooth edges (FXAA)' },
			{ tab: 'graphics', group: 'Image', key: 'Bloom', label: 'Bloom', hint: 'A soft glow around bright light.' },
			{ tab: 'graphics', group: 'Image', key: 'Bloom_Strength', label: 'Bloom strength', min: 0, max: 0.45, step: 0.01, format: (v) => percent(v / 0.45) },
			{ tab: 'graphics', group: 'Image', key: 'Light_Leak_Fix', label: 'Stop light leaks', hint: 'Keeps sunlight from showing through thin walls.', options: [{ label: 'Off', value: 0 }, { label: 'Medium', value: 1 }, { label: 'High', value: 2 }], handler: (v) => w.setLightLeakFix(v) },
			{ tab: 'graphics', group: 'Shadows', key: 'Shadows', label: 'Shadows', handler: (v) => w.setShadowsEnabled(v) },
			{ tab: 'graphics', group: 'Shadows', key: 'Shadow_Distance', label: 'Shadow distance', min: 50, max: 600, step: 10, format: metres, handler: (v) => w.setShadowDistance(v) },
			{ tab: 'graphics', group: 'Shadows', key: 'Shadow_LOD', label: 'Drop shadows of far-away objects' },
			{ tab: 'graphics', group: 'Shadows', key: 'Shadow_LOD_Distance', label: 'Drop them beyond', min: 20, max: 500, step: 10, format: metres },
			{ tab: 'graphics', group: 'Screen', key: 'UI_Transparency', label: 'See-through panels', min: 0, max: 75, step: 1, format: (v) => Math.round(v) + '%', handler: () => this.applyTransparency() },
			{ tab: 'graphics', group: 'Screen', key: 'Show_Control_Hints', label: 'Key hints', hint: 'The keys for what you\'re doing, bottom right.', handler: () => w.applyControlHints() },
			{ tab: 'graphics', group: 'Screen', key: 'Debug_FPS', label: 'Frame rate counter', handler: (v) => w.setDebugFPS(v) },

			// Controls
			{ tab: 'controls', group: 'Mouse', key: 'Pointer_Lock', label: 'Lock the mouse to the game', hint: 'Click the game to lock it. Esc lets go.', handler: (v) => w.inputManager?.setPointerLock(v) },
			{ tab: 'controls', group: 'Mouse', key: 'Mouse_Sensitivity', label: 'Mouse sensitivity', min: 0, max: 1, step: 0.01, format: percent, handler: (v) => w.cameraOperator?.setSensitivity(v, v * 0.8) },
			{ tab: 'controls', group: 'Controller', key: 'Controller_Enabled', label: 'Use a controller', hint: 'Xbox and most other controllers.' },
			{ tab: 'controls', group: 'Controller', key: 'Controller_Sensitivity', label: 'Stick sensitivity', min: 0.1, max: 3, step: 0.05, format: factor },
			{ tab: 'controls', group: 'Controller', key: 'Controller_Camera_Sensitivity', label: 'Camera speed', min: 0.1, max: 8, step: 0.1, format: (v) => v.toFixed(1) },
			{ tab: 'controls', group: 'Controller', key: 'Controller_Deadzone', label: 'Stick dead zone', hint: 'Raise it if the camera or character drifts on its own.', min: 0, max: 0.45, step: 0.01, format: percent },
			{ tab: 'controls', group: 'Controller', key: 'Controller_Invert_Y', label: 'Invert camera up and down' },
			{ tab: 'controls', group: 'Controller', label: 'Test or set up a controller', action: () => this.showController() },

			// Online
			{ tab: 'online', group: 'Players', key: 'Name_Tags', label: 'Name tags' },
			{ tab: 'online', group: 'Chat', key: 'Chat_Enabled', label: 'Text chat', hint: 'Only shown while you\'re in a lobby.' },
			{ tab: 'online', group: 'Chat', key: 'Chat_Proximity_Radius', label: 'Nearby means within', min: 5, max: 150, step: 1, format: metres },
			{ tab: 'online', group: 'Voice', key: 'Voice_Enabled', label: 'Voice chat', hint: 'Your browser asks for the microphone the first time.' },
			{ tab: 'online', group: 'Voice', key: 'Voice_Mode', label: 'Hear', options: [{ label: 'Players nearby', value: 0 }, { label: 'Everyone', value: 1 }], handler: (v) => this.network.voice.setMode(v === 0 ? 'proximity' : 'full') },
			{ tab: 'online', group: 'Voice', key: 'Voice_Proximity_Radius', label: 'Nearby means within', min: 5, max: 150, step: 1, format: metres },
			{ tab: 'online', group: 'Voice', key: 'Push_To_Talk', label: 'Push to talk', hint: 'Your microphone is only on while you hold the button under the chat.', handler: (v) => this.network.voice.setPushToTalk(v) },
			{ tab: 'online', group: 'Voice', key: 'Voice_Volume', label: 'Volume', min: 0, max: 1, step: 0.01, format: percent },

			// Advanced
			{ tab: 'advanced', group: 'Shadow detail', key: 'Shadow_Map_Size', label: 'Shadow resolution', min: 512, max: 12288, step: 512, format: (v) => Math.round(v) + ' px', handler: (v) => w.setShadowMapSize(v) },
			{ tab: 'advanced', group: 'Shadow detail', key: 'Shadow_Radius', label: 'Shadow softness', min: 0, max: 8, step: 0.1, format: (v) => v.toFixed(1), handler: (v) => w.setShadowRadius(v) },
			{ tab: 'advanced', group: 'Shadow detail', key: 'Shadow_Light_Intensity', label: 'Sunlight strength', min: 0, max: 5, step: 0.1, format: (v) => v.toFixed(1), handler: (v) => w.setShadowLightIntensity(v) },
			{ tab: 'advanced', group: 'Shadow detail', key: 'Shadow_Bias', label: 'Shadow bias', hint: 'Fixes striped or detached shadows. Leave it unless you see them.', min: -0.001, max: 0.001, step: 0.00001, format: (v) => v.toFixed(5), handler: (v) => w.setShadowBias(v) },
			{ tab: 'advanced', group: 'Shadow detail', key: 'Shadow_Normal_Bias', label: 'Shadow normal bias', min: 0, max: 0.1, step: 0.001, format: (v) => v.toFixed(3), handler: (v) => w.setShadowNormalBias(v) },
			{ tab: 'advanced', group: 'Gameplay', key: 'Player_Vehicle_Collisions', label: 'Characters bump into vehicles', handler: (v) => w.applyPlayerVehicleCollisions(v) },
			{ tab: 'advanced', group: 'Debugging', key: 'Debug_Physics', label: 'Show physics shapes', handler: (v) => w.setDebugPhysics(v) },
		];
	}

	private addSettingRow(setting: SettingRow): void
	{
		if (setting.action !== undefined)
		{
			const list = this.addList('menu-list-inline');
			this.addItem(list, setting.label, setting.action);
			return;
		}

		const id = 'setting-' + setting.key;
		const value = this.world.params[setting.key];
		const row = document.createElement('div');
		row.className = 'menu-row';

		const label = document.createElement('label');
		label.className = 'menu-row-label';
		label.htmlFor = id;
		label.textContent = setting.label;
		if (setting.hint !== undefined)
		{
			const hint = document.createElement('small');
			hint.textContent = setting.hint;
			label.appendChild(hint);
		}
		row.appendChild(label);

		const control = document.createElement('div');
		control.className = 'menu-row-control';
		row.appendChild(control);

		if (setting.options !== undefined)
		{
			const wrap = document.createElement('span');
			wrap.className = 'menu-select-wrap';
			const select = document.createElement('select');
			select.id = id;
			select.className = 'menu-select';
			for (const option of setting.options)
			{
				const item = document.createElement('option');
				item.value = String(option.value);
				item.textContent = option.label;
				select.appendChild(item);
			}
			select.value = String(value);
			select.onchange = () => {
				const match = setting.options.find((o) => String(o.value) === select.value);
				this.changeSetting(setting, match !== undefined ? match.value : value);
			};
			wrap.appendChild(select);
			control.appendChild(wrap);
		}
		else if (typeof value === 'boolean')
		{
			const state = document.createElement('span');
			state.className = 'menu-row-value';
			state.textContent = value ? 'On' : 'Off';
			const input = document.createElement('input');
			input.type = 'checkbox';
			input.id = id;
			input.className = 'menu-switch';
			input.setAttribute('role', 'switch');
			input.checked = value;
			input.onchange = () => {
				state.textContent = input.checked ? 'On' : 'Off';
				this.changeSetting(setting, input.checked);
			};
			control.appendChild(state);
			control.appendChild(input);
		}
		else if (typeof value === 'number')
		{
			const format = setting.format || ((v: number) => String(v));
			const input = document.createElement('input');
			input.type = 'range';
			input.id = id;
			input.className = 'menu-range';
			input.min = String(setting.min !== undefined ? setting.min : 0);
			input.max = String(setting.max !== undefined ? setting.max : 1);
			input.step = String(setting.step !== undefined ? setting.step : 0.01);
			input.value = String(value);
			const output = document.createElement('output');
			output.className = 'menu-row-value';
			output.htmlFor.add(id);
			output.textContent = format(value);
			input.oninput = () => {
				const v = Number(input.value);
				output.textContent = format(v);
				this.changeSetting(setting, v);
			};
			control.appendChild(input);
			control.appendChild(output);
		}
		this.content.appendChild(row);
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
		const params = this.world.params || {};
		document.body.classList.toggle('chat-disabled', params.Chat_Enabled === false);
		document.body.classList.toggle('chat-hidden', this.chatHidden);
		document.body.classList.toggle('chat-online', this.network.inMultiplayer === true);
		document.body.classList.toggle('voice-ptt', params.Voice_Enabled === true && params.Push_To_Talk === true);
	}

	private chatAvailable(): boolean
	{
		return this.network.inMultiplayer === true && this.world.params.Chat_Enabled !== false && !this.chatHidden;
	}

	public applyTransparency(): void
	{
		const amount = Math.max(0, Math.min(75, Number(this.world.params.UI_Transparency) || 0));
		const uiAlpha = 1 - amount / 100;
		const raceAlpha = 1 - Math.max(25, amount) / 100;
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

		const tabs = document.createElement('div');
		tabs.className = 'chat-tabs';
		const everyone = document.createElement('button');
		everyone.type = 'button';
		everyone.textContent = 'Everyone';
		const nearby = document.createElement('button');
		nearby.type = 'button';
		nearby.textContent = 'Nearby';
		const select = (channel: ChatChannel) => {
			this.channel = channel;
			everyone.classList.toggle('active', channel === 'global');
			nearby.classList.toggle('active', channel === 'proximity');
			this.chatInput.placeholder = channel === 'global' ? 'Message everyone' : 'Message players nearby';
		};
		everyone.onclick = () => select('global');
		nearby.onclick = () => select('proximity');
		tabs.appendChild(everyone);
		tabs.appendChild(nearby);

		const hide = document.createElement('span');
		hide.className = 'chat-hide';
		const key = document.createElement('kbd');
		key.textContent = 'T';
		hide.appendChild(key);
		hide.appendChild(document.createTextNode(' hides'));
		tabs.appendChild(hide);
		this.chat.appendChild(tabs);

		this.chatLog = document.createElement('div');
		this.chatLog.className = 'chat-log';
		this.chatLog.setAttribute('aria-live', 'polite');
		this.chat.appendChild(this.chatLog);
		this.addChatEmptyLine();

		const row = document.createElement('div');
		row.className = 'chat-row';
		this.chatInput = document.createElement('input');
		this.chatInput.type = 'text';
		this.chatInput.maxLength = 200;
		this.chatInput.onkeydown = (event: KeyboardEvent) => {
			if (event.code === 'Enter' || event.code === 'NumpadEnter')
			{
				event.preventDefault();
				const had = this.chatInput.value.trim().length > 0;
				if (had) this.sendChat();
				this.chatInput.blur();	// back to the game
			}
		};
		const send = document.createElement('button');
		send.type = 'button';
		send.textContent = 'Send';
		send.onclick = () => this.sendChat();
		row.appendChild(this.chatInput);
		row.appendChild(send);
		this.chat.appendChild(row);
		select('global');

		const pushTalk = document.createElement('button');
		pushTalk.type = 'button';
		pushTalk.id = 'push-to-talk';
		pushTalk.className = 'push-to-talk';
		pushTalk.textContent = 'Hold to talk';
		const startTalking = (event: Event) => {
			event.preventDefault(); event.stopPropagation();
			pushTalk.classList.add('active');
			this.network.voice.startTalking();
		};
		const stopTalking = (event: Event) => {
			event.preventDefault(); event.stopPropagation();
			pushTalk.classList.remove('active');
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

	private addChatEmptyLine(): void
	{
		const empty = document.createElement('div');
		empty.className = 'chat-line chat-empty';
		const key = document.createElement('kbd');
		key.textContent = 'Enter';
		empty.appendChild(document.createTextNode('No messages yet. Press '));
		empty.appendChild(key);
		empty.appendChild(document.createTextNode(' to chat.'));
		this.chatLog.appendChild(empty);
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
		this.addChatEmptyLine();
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

		const empty = this.chatLog.querySelector('.chat-empty');
		if (empty !== null) this.chatLog.removeChild(empty);

		const line = document.createElement('div');
		line.className = 'chat-line';
		const name = document.createElement('b');
		name.textContent = msg.username;
		line.appendChild(name);
		if (msg.channel === 'proximity')
		{
			const where = document.createElement('span');
			where.className = 'chat-where';
			where.textContent = ' nearby';
			line.appendChild(where);
		}
		line.appendChild(document.createTextNode('  ' + msg.text));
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
				for (const text of [row.username, (row.online ? 'Online' : 'Offline') + (row.banned ? ', banned' : ''), lobbyLabel(row.lobby) || 'None'])
				{
					const td = document.createElement('td');
					td.textContent = text;
					tr.appendChild(td);
				}
				const actions = document.createElement('td');
				const kick = document.createElement('button');
				kick.type = 'button';
				kick.textContent = 'Kick';
				kick.onclick = () => this.network.kick(row.uid);
				const ban = document.createElement('button');
				ban.type = 'button';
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

	/** Clear the column and start a screen: a Back link and a title, except on the main menu. */
	private beginScreen(screen: Screen, title: string, back: () => void): void
	{
		this.screen = screen;
		this.backAction = back;
		this.nameDetail = null;
		this.content.innerHTML = '';
		this.scroll.scrollTop = 0;
		this.panel.classList.toggle('menu-panel-main', screen === 'main');
		if (screen === 'main' || title === null) return;

		const header = document.createElement('div');
		header.className = 'menu-header';
		const backButton = document.createElement('button');
		backButton.type = 'button';
		backButton.className = 'menu-back';
		backButton.dataset.role = 'back';
		backButton.textContent = 'Back';
		backButton.onclick = back;
		const heading = document.createElement('h2');
		heading.className = 'menu-title';
		heading.textContent = title;
		header.appendChild(backButton);
		header.appendChild(heading);
		this.content.appendChild(header);
	}

	private addIntro(text: string): void
	{
		const intro = document.createElement('p');
		intro.className = 'menu-intro';
		intro.textContent = text;
		this.content.appendChild(intro);
	}

	private addGroupLabel(text: string): void
	{
		const label = document.createElement('h3');
		label.className = 'menu-group';
		label.textContent = text;
		this.content.appendChild(label);
	}

	private addList(className: string): HTMLElement
	{
		const list = document.createElement('div');
		list.className = 'menu-list ' + className;
		this.content.appendChild(list);
		return list;
	}

	private addItem(list: HTMLElement, label: string, onClick: () => void, options: { primary?: boolean, detail?: string, note?: string, tag?: string } = {}): HTMLButtonElement
	{
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'menu-item' + (options.primary ? ' primary' : '');
		const text = document.createElement('span');
		text.className = 'menu-item-label';
		text.textContent = label;
		if (options.note !== undefined && options.note !== '')
		{
			const note = document.createElement('small');
			note.className = 'menu-item-note';
			note.textContent = options.note;
			text.appendChild(note);
		}
		button.appendChild(text);
		if (options.detail !== undefined || options.tag !== undefined)
		{
			const detail = document.createElement('span');
			detail.className = options.tag !== undefined ? 'menu-item-tag' : 'menu-item-detail';
			detail.textContent = options.tag !== undefined ? options.tag : options.detail;
			button.appendChild(detail);
		}
		button.onclick = onClick;
		list.appendChild(button);
		return button;
	}

	/** The key legend along the bottom of the column: controller buttons if one is connected, else keys. */
	private renderFooter(): void
	{
		this.footer.innerHTML = '';
		const pad = this.world.inputManager?.gamepadManager?.getStatus() !== null && this.world.inputManager?.gamepadManager !== undefined && this.world.params.Controller_Enabled !== false;
		const keys: [string[], string][] = [];
		if (pad)
		{
			if (this.screen === 'controller') keys.push([['Menu'], 'Choose'], [['View'], 'Back']);
			else
			{
				keys.push([['A'], 'Choose'], [['B'], 'Back']);
				if (this.screen === 'settings') keys.push([['Left', 'Right'], 'Change value']);
				if (this.started) keys.push([['LB'], 'Close menu']);
			}
		}
		else if (this.screen === 'main')
		{
			if (this.started) keys.push([['Esc'], 'Back to the game']);
			keys.push([['B'], 'Spawn a car'], [['H'], 'Hide side panels']);
			if (this.network.inMultiplayer) keys.push([['Enter'], 'Chat']);
		}
		else keys.push([['Esc'], 'Back']);

		for (const [caps, text] of keys)
		{
			const item = document.createElement('span');
			item.className = 'menu-key';
			for (const cap of caps)
			{
				const kbd = document.createElement('kbd');
				kbd.textContent = cap;
				item.appendChild(kbd);
			}
			item.appendChild(document.createTextNode(text));
			this.footer.appendChild(item);
		}
		this.footer.style.display = keys.length > 0 ? '' : 'none';
	}

	private refreshName(): void
	{
		if (this.nameDetail !== null) this.nameDetail.textContent = this.network.isSignedIn() ? this.network.username : 'Not set';
	}

	private setStatus(message: string): void
	{
		if (!this.visible)
		{
			this.world.console?.addMessage(message);
			return;
		}
		this.notice.textContent = message;
		if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
		this.noticeTimer = window.setTimeout(() => { this.notice.textContent = ''; this.noticeTimer = null; }, 8000);
	}
}
