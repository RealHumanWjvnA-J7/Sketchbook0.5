export declare type ChatChannel = 'global' | 'proximity';
export interface ChatMessage {
    uid: string;
    username: string;
    text: string;
    channel: ChatChannel;
    radius: number;
    at: number;
    position: number[];
}
