// Streams the app's window to the headset and plays the headset's pointer and
// keys back into it, through Chromium's DevTools protocol. Only this window is
// ever seen or controlled, never the rest of the laptop.
import type { WebContents } from "electron";
import type { Message } from "../src/link/protocol";

const MAX_WIDTH = 1920;
const MAX_HEIGHT = 1200;
const QUALITY = 80;
const DOUBLE_CLICK_MS = 500;

const BUTTONS = { left: 1, right: 2, middle: 4 } as const;
type Button = keyof typeof BUTTONS;

const KEYS: Record<string, { code: number; text?: string }> = {
  Enter: { code: 13, text: "\r" }, Escape: { code: 27 }, Tab: { code: 9 },
  Backspace: { code: 8 }, Delete: { code: 46 }, Left: { code: 37 }, Up: { code: 38 },
  Right: { code: 39 }, Down: { code: 40 }, Home: { code: 36 }, End: { code: 35 },
};
const KEY_NAMES: Record<string, string> = { Left: "ArrowLeft", Right: "ArrowRight", Up: "ArrowUp", Down: "ArrowDown" };

const number = (value: unknown, fallback = 0) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;
const share = (value: unknown) => Math.min(1, Math.max(0, number(value)));

export class ScreenLink {
  private held = 0;
  private last = { x: 0, y: 0 };
  private click = { time: 0, x: 0, y: 0, count: 0 };
  private seq = 0;
  /** Chromium holds back the next picture until its session id is returned. */
  private waiting = new Map<number, number>();

  constructor(
    private contents: WebContents,
    private size: () => [number, number],
    private frame: (seq: number, width: number, height: number, jpeg: Uint8Array) => void,
  ) {}

  async start(): Promise<void> {
    const devtools = this.contents.debugger;
    if (!devtools.isAttached()) {
      devtools.attach("1.3");
      devtools.on("message", (_event, method, params) => {
        if (method !== "Page.screencastFrame") return;
        this.waiting.set(++this.seq, params.sessionId);
        this.frame(
          this.seq, Math.round(params.metadata.deviceWidth), Math.round(params.metadata.deviceHeight),
          Buffer.from(params.data, "base64"),
        );
      });
    }
    this.waiting.clear();
    // Typing and menus must work while another window is in front.
    await this.call("Emulation.setFocusEmulationEnabled", { enabled: true });
    await this.call("Page.enable");
    await this.call("Page.startScreencast", {
      format: "jpeg", quality: QUALITY, maxWidth: MAX_WIDTH, maxHeight: MAX_HEIGHT,
    });
  }

  stop(): void {
    if (this.contents.isDestroyed() || !this.contents.debugger.isAttached()) return;
    if (this.held) this.mouse("mouseReleased", this.last, "left", 1);
    this.held = 0;
    this.waiting.clear();
    this.contents.debugger.removeAllListeners("message");
    this.contents.debugger.detach();
  }

  /** The headset has drawn picture `seq`. */
  shown(seq: number): void {
    const sessionId = this.waiting.get(seq);
    this.waiting.delete(seq);
    if (sessionId !== undefined) void this.call("Page.screencastFrameAck", { sessionId });
  }

  private async call(method: string, params: object = {}): Promise<void> {
    try {
      await this.contents.debugger.sendCommand(method, params);
    } catch (error) {
      if (!this.contents.isDestroyed()) console.warn(`${method}: ${error}`);
    }
  }

  private mouse(type: string, at: { x: number; y: number }, button: Button | "none", clickCount: number, more = {}) {
    void this.call("Input.dispatchMouseEvent", { type, ...at, button, buttons: this.held, clickCount, ...more });
  }

  pointer(message: Message): void {
    const [width, height] = this.size();
    const at = { x: share(message.x) * (width - 1), y: share(message.y) * (height - 1) };
    this.last = at;
    const button = (message.button as Button) in BUTTONS ? (message.button as Button) : "left";
    const heldButton = (Object.keys(BUTTONS) as Button[]).find((b) => this.held & BUTTONS[b]) ?? "none";
    switch (message.action) {
      case "move":
        this.mouse("mouseMoved", at, heldButton, 0);
        break;
      case "down": {
        const near = Math.hypot(at.x - this.click.x, at.y - this.click.y) < 6;
        const again = near && Date.now() - this.click.time < DOUBLE_CLICK_MS;
        this.click = { time: Date.now(), ...at, count: again ? this.click.count + 1 : 1 };
        this.held |= BUTTONS[button];
        this.mouse("mousePressed", at, button, this.click.count);
        break;
      }
      case "up":
        this.held &= ~BUTTONS[button];
        this.mouse("mouseReleased", at, button, this.click.count);
        break;
      case "wheel":
        this.mouse("mouseWheel", at, "none", 0, { deltaX: 0, deltaY: -120 * Math.max(-10, Math.min(10, number(message.steps))) });
        break;
    }
  }

  key(message: Message): void {
    const press = (key: string, code: number, text?: string) => {
      const event = { key, windowsVirtualKeyCode: code };
      void this.call("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", text, ...event });
      void this.call("Input.dispatchKeyEvent", { type: "keyUp", ...event });
    };
    const named = typeof message.key === "string" ? KEYS[message.key] : undefined;
    if (named) press(KEY_NAMES[message.key as string] ?? (message.key as string), named.code, named.text);
    else if (typeof message.text === "string") {
      for (const character of message.text.slice(0, 256)) press(character, character.toUpperCase().charCodeAt(0), character);
    }
  }
}
