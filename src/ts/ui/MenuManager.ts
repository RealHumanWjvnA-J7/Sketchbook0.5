import { World } from '../world/World';
import { NetworkManager, LOBBY_NAMES, AdminUserRow } from '../net/NetworkManager';
import { ChatChannel } from '../net/types';
import { firebaseConfig, firebaseConfigured, saveFirebaseConfig, FirebaseConfigShape } from '../net/firebaseConfig';

type Screen = 'main' | 'play' | 'settings' | 'account' | 'admin' | 'lobbies';

interface SettingRow
{
	key: string;
	label: string;
	min?: number;
	max?: number;
	step?: number;
	handler?: (value: any) => void;
}

export class MenuManager
{
	public world: World;
	public network: NetworkManager;
	public visible: boolean = true;
	public screen: Screen = 'main';

	private root: HTMLElement;
	private panel: HTMLElement;
	private content: HTMLElement;
	private chat: HTMLElement;
	private chatLog: HTMLElement;
	private chatInput: HTMLInputElement;
	private channel: ChatChannel = 'global';
	private status: HTMLElement;
	private adminTimer: number = null;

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
		network.onNotice.push((msg) => this.setStatus(msg));

		this.applyTransparency();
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
		this.addButton('Settings', () => this.showSettings());
		this.addButton('Account Settings', () => this.showAccount());

		if (this.network.isAdmin) this.addButton('Admin', () => this.showAdmin());

		this.addNote(this.network.isSignedIn()
			? 'Signed in as ' + this.network.username + (this.network.isAdmin ? ' (admin)' : '')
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
			this.addNote('Sign in to join a lobby.');
		}

		const counts = this.network.getLobbyCounts();
		for (const lobby of LOBBY_NAMES)
		{
			this.addButton(lobby + '  (' + (counts[lobby] || 0) + ')', () => {
				if (!this.network.isSignedIn())
				{
					this.setStatus('Sign in first to join ' + lobby + '.');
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

		for (const setting of this.settings)
		{
			const value = this.world.params[setting.key];
			if (typeof value === 'boolean') this.addCheckbox(setting.label, value, (v) => this.changeSetting(setting, v));
			else if (typeof value === 'number') this.addSlider(setting.label, value, setting.min || 0, setting.max || 1, setting.step || 0.01, (v) => this.changeSetting(setting, v));
		}

		this.addButton('Back', () => this.showMainMenu());
	}

	public showAccount(): void
	{
		this.screen = 'account';
		this.clear();
		this.addTitle('Account Settings');

		const userName = this.addInput('User Name');
		const password = this.addInput('Password', true);

		this.addButton('Sign in', () => {
			this.network.signUp(userName.value, password.value).then(() => this.showAccount()).catch((e) => this.setStatus(e.message));
		}, true);
		this.addButton('Log in', () => {
			this.network.logIn(userName.value, password.value).then(() => this.showAccount()).catch((e) => this.setStatus(e.message));
		});
		this.addButton('Log out', () => {
			this.network.logOut().then(() => this.showAccount()).catch((e) => this.setStatus(e.message));
		});

		this.addNote('Signed in: ' + (this.network.username || 'none'));
		this.addNote('Firebase: ' + (firebaseConfigured() && this.network.enabled ? 'online' : 'offline — fill the web config below'));

		this.addTitle('Firebase web config');
		const configKeys: (keyof FirebaseConfigShape)[] = [
			'apiKey', 'authDomain', 'databaseURL', 'projectId', 'storageBucket', 'messagingSenderId', 'appId',
		];
		const configInputs: { [key: string]: HTMLInputElement } = {};
		for (const key of configKeys)
		{
			const input = this.addInput(key);
			const current = String(firebaseConfig[key] || '');
			input.value = current.indexOf('REPLACE_') === 0 ? '' : current;
			configInputs[key] = input;
		}
		this.addButton('Save Firebase config + reload', () => {
			const next: FirebaseConfigShape = Object.assign({}, firebaseConfig);
			for (const key of configKeys)
			{
				const value = configInputs[key].value.trim();
				if (value) (next as any)[key] = value;
			}
			saveFirebaseConfig(next);
			window.location.reload();
		});

		this.addNote('Or paste the whole firebaseConfig object from Firebase console:');
		const pasteConfig = this.addTextArea('Paste config');
		pasteConfig.placeholder = 'const firebaseConfig = { apiKey: "...", authDomain: "...", ... };';
		this.addButton('Apply pasted config + reload', () => {
			const parsed = this.parseFirebaseConfig(pasteConfig.value);
			if (parsed === null)
			{
				this.setStatus('Could not read that config. Paste the firebaseConfig object.');
				return;
			}
			saveFirebaseConfig(parsed);
			window.location.reload();
		});

		this.addNote('Web config is public. Do not paste service accounts or private keys.');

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

	public hideMenu(): void
	{
		this.visible = false;
		document.body.classList.remove('menu-open');
		this.root.style.display = 'none';
	}

	public showMenu(): void
	{
		this.visible = true;
		this.showMainMenu();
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
			{ key: 'UI_Transparency', label: 'UI Transparency', min: 0, max: 75, step: 1, handler: () => this.applyTransparency() },
			{ key: 'Pointer_Lock', label: 'Pointer Lock' },
			{ key: 'Mouse_Sensitivity', label: 'Mouse Sensitivity', min: 0, max: 1, step: 0.01 },
			{ key: 'Time_Scale', label: 'Time Scale', min: 0, max: 1, step: 0.01, handler: (v) => this.world.setTimeScale(v) },
			{ key: 'Shadows', label: 'Shadows', handler: (v) => this.world.setShadowsEnabled(v) },
			{ key: 'Shadow_Map_Size', label: 'Shadow Map Size', min: 512, max: 4096, step: 512, handler: (v) => this.world.setShadowMapSize(v) },
			{ key: 'Shadow_Bias', label: 'Shadow Bias', min: -0.001, max: 0.001, step: 0.00001, handler: (v) => this.world.setShadowBias(v) },
			{ key: 'Shadow_Radius', label: 'Shadow Radius', min: 0, max: 8, step: 0.1, handler: (v) => this.world.setShadowRadius(v) },
			{ key: 'Shadow_Distance', label: 'Shadow Distance', min: 50, max: 600, step: 1, handler: (v) => this.world.setShadowDistance(v) },
			{ key: 'FXAA', label: 'FXAA' },
			{ key: 'VSync', label: 'V-Sync' },
			{ key: 'Bloom', label: 'Bloom' },
			{ key: 'Bloom_Strength', label: 'Bloom Strength', min: 0, max: 0.45, step: 0.01 },
			{ key: 'Day_Night_Cycle', label: 'Day / Night' },
			{ key: 'Object_LOD', label: 'Object LOD' },
			{ key: 'Player_Vehicle_Collisions', label: 'Player / Vehicle Collisions', handler: (v) => this.world.applyPlayerVehicleCollisions(v) },
			{ key: 'Chat_Enabled', label: 'Chat' },
			{ key: 'Chat_Proximity_Radius', label: 'Chat Proximity Radius', min: 5, max: 150, step: 1 },
			{ key: 'Voice_Enabled', label: 'Voice Chat' },
			{ key: 'Voice_Mode', label: 'Voice Mode', min: 0, max: 1, step: 1, handler: (v) => this.network.voice.setMode(v === 0 ? 'proximity' : 'full') },
			{ key: 'Voice_Proximity_Radius', label: 'Voice Proximity Radius', min: 5, max: 150, step: 1 },
			{ key: 'Voice_Volume', label: 'Voice Volume', min: 0, max: 1, step: 0.01 },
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
		this.chat.appendChild(row);

		document.body.appendChild(this.chat);
	}

	private sendChat(): void
	{
		const radius = Number(this.world.params.Chat_Proximity_Radius) || 35;
		this.network.sendChat(this.chatInput.value, this.channel, radius);
		this.chatInput.value = '';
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

	private addTextArea(labelText: string): HTMLTextAreaElement
	{
		const row = document.createElement('label');
		row.className = 'menu-setting menu-setting-textarea';
		const span = document.createElement('span');
		span.textContent = labelText;
		const area = document.createElement('textarea');
		area.rows = 4;
		area.className = 'menu-textarea';
		row.appendChild(span);
		row.appendChild(area);
		this.content.appendChild(row);
		return area;
	}

	private parseFirebaseConfig(text: string): FirebaseConfigShape | null
	{
		const match = text.match(/\{[\s\S]*\}/);
		if (match === null) return null;

		let source = match[0]
			.replace(/,(\s*[}\]])/g, '$1')
			.replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":');

		try
		{
			const parsed = JSON.parse(source);
			const next: FirebaseConfigShape = Object.assign({}, firebaseConfig);
			const keys: (keyof FirebaseConfigShape)[] = [
				'apiKey', 'authDomain', 'databaseURL', 'projectId', 'storageBucket', 'messagingSenderId', 'appId',
			];
			let found = 0;
			for (const key of keys)
			{
				if (typeof parsed[key] === 'string' && parsed[key].length > 0)
				{
					(next as any)[key] = parsed[key];
					found++;
				}
			}
			return found > 0 ? next : null;
		}
		catch (e) { return null; }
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
