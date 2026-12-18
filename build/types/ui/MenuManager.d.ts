import { World } from '../world/World';
import { NetworkManager } from '../net/NetworkManager';
declare type Screen = 'main' | 'play' | 'settings' | 'account' | 'admin' | 'lobbies' | 'controller' | 'players';
declare type SettingsTab = 'graphics' | 'controls' | 'online' | 'advanced';
export declare function lobbyLabel(lobby: string): string;
export declare class MenuManager {
    world: World;
    network: NetworkManager;
    visible: boolean;
    screen: Screen;
    chatHidden: boolean;
    /** Set once the player has left the first menu, so Esc can go back to the game. */
    started: boolean;
    private root;
    private panel;
    private scroll;
    private content;
    private notice;
    private footer;
    private noticeTimer;
    private backAction;
    private nameDetail;
    private chat;
    private chatLog;
    private chatInput;
    private channel;
    private adminTimer;
    private playersTimer;
    private settings;
    private settingsTab;
    private controllerListening;
    constructor(world: World, network: NetworkManager);
    showMainMenu(): void;
    /** Kept for older callers: "Play" now starts straight away, maps have their own screen. */
    showPlayMenu(): void;
    showMaps(): void;
    showLobbies(): void;
    showSettings(tab?: SettingsTab): void;
    /**
     * Live controller test + guided setup. The setup asks for each control in turn and stores
     * the result for that controller, for pads the browser doesn't map as standard.
     */
    showController(): void;
    private renderController;
    private renderControllerLive;
    showAccount(): void;
    showAdmin(): void;
    /** Who's in the lobby, how far away, and a way to meet up. */
    showPlayers(): void;
    hideMenu(): void;
    showMenu(): void;
    toggleMenu(): void;
    private inputManagerResetControls;
    /** Esc: back one screen, or out of the menu; opens it in game. Enter: chat (online). */
    private onKeyDown;
    private startSingleplayer;
    private startMultiplayer;
    private launchMap;
    private buildSettings;
    private addSettingRow;
    private changeSetting;
    toggleChat(): void;
    applyChatVisibility(): void;
    private chatAvailable;
    applyTransparency(): void;
    private buildChat;
    private addChatEmptyLine;
    private sendChat;
    private clearChat;
    private appendChat;
    private refreshAdminRows;
    /** Clear the column and start a screen: a Back link and a title, except on the main menu. */
    private beginScreen;
    private addIntro;
    private addGroupLabel;
    private addList;
    private addItem;
    /** The key legend along the bottom of the column: controller buttons if one is connected, else keys. */
    private renderFooter;
    private refreshName;
    private setStatus;
}
export {};
