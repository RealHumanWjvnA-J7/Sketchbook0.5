import { World } from '../world/World';
import { NetworkManager } from '../net/NetworkManager';
declare type Screen = 'main' | 'play' | 'settings' | 'account' | 'admin' | 'lobbies' | 'controller' | 'players';
export declare class MenuManager {
    world: World;
    network: NetworkManager;
    visible: boolean;
    screen: Screen;
    chatHidden: boolean;
    private root;
    private panel;
    private content;
    private chat;
    private chatLog;
    private chatInput;
    private channel;
    private status;
    private adminTimer;
    private playersTimer;
    private settings;
    constructor(world: World, network: NetworkManager);
    showMainMenu(): void;
    showPlayMenu(): void;
    showLobbies(): void;
    showSettings(): void;
    /**
     * Live controller test + guided setup. The setup asks for each control in turn and stores
     * the result for that controller, for pads the browser doesn't map as standard.
     */
    showController(): void;
    private controllerListening;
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
    private startSingleplayer;
    private startMultiplayer;
    private buildSettings;
    private changeSetting;
    toggleChat(): void;
    applyChatVisibility(): void;
    applyTransparency(): void;
    private buildChat;
    private sendChat;
    private clearChat;
    private appendChat;
    private refreshAdminRows;
    private clear;
    private addTitle;
    private addSection;
    private addNote;
    private addButton;
    private addSelect;
    private addCheckbox;
    private addSlider;
    private addInput;
    private refreshStatus;
    private setStatus;
}
export {};
