// What Electron's preload script offers to the window as `window.desktop`.
import type { Message } from "./protocol";

export interface LinkStatus {
  on: boolean;
  connected: boolean;
  code: string;
  addresses: string[];
  error?: string;
}

export interface DesktopApi {
  link: {
    start(): Promise<void>;
    stop(): Promise<void>;
    send(message: Message): void;
    sendMesh(packed: Uint8Array): void;
    onStatus(fn: (status: LinkStatus) => void): void;
    onMessage(fn: (message: Message) => void): void;
  };
  files: {
    /** Names in the "VR CAD" folder in Documents, newest first. */
    list(): Promise<string[]>;
    read(name: string): Promise<string>;
    write(name: string, data: string | Uint8Array): Promise<string>;
  };
}

declare global {
  interface Window { desktop?: DesktopApi }
}
