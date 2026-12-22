// The window's half of the headset link: sends the model and what the forearm
// toolbar shows, and carries out what the headset asks for.
import type { LinkStatus } from "../link/desktop";
import { BODY, packMesh, type Message } from "../link/protocol";
import { headsetToolbar, COMMANDS } from "./commands";
import { dimensionsOf, setDimension } from "./dimensions";
import { $, el } from "./dom";
import type { App } from "./app";

const COLOR: [number, number, number, number] = [0x9f / 255, 0xb4 / 255, 0xc8 / 255, 1];

const typing = () => {
  const focused = document.activeElement;
  return focused instanceof HTMLInputElement && focused.type !== "file" && document.hasFocus();
};

export class Headset {
  private link = window.desktop?.link;
  private connected = false;
  private lastState = "";
  private sketchWaiting = false;
  private status: LinkStatus = { on: false, connected: false, code: "", addresses: [] };

  constructor(private app: App) {
    const button = $<HTMLButtonElement>("#headset");
    if (!this.link) {
      button.remove();
      return;
    }
    button.addEventListener("click", () => {
      const panel = $("#headset-panel");
      panel.hidden = !panel.hidden;
      if (!panel.hidden && !this.status.on) void this.link!.start();
    });
    this.link.onStatus((status) => {
      if (status.connected && !this.status.connected) $("#headset-panel").hidden = true;
      this.status = status;
      this.render();
    });
    this.link.onMessage((message) => {
      try {
        this.receive(message);
      } catch (error) {
        this.link!.send({ t: "error", text: String(error) });
        console.error(error);
      }
    });
    for (const event of ["focusin", "focusout"]) {
      document.addEventListener(event, () => setTimeout(() => this.sendState()));
    }
  }

  private render(): void {
    const { on, connected, code, addresses, error } = this.status;
    const button = $("#headset");
    button.textContent = connected ? "Headset connected" : "Connect headset";
    button.classList.toggle("on", connected);
    const off = el("button", { textContent: connected ? "Disconnect" : "Turn off" });
    off.addEventListener("click", () => { void this.link!.stop(); $("#headset-panel").hidden = true; });
    $("#headset-panel").replaceChildren(...(error ? [el("p", { class: "err", textContent: error })]
      : connected ? [el("p", { textContent: "The headset shows this window and the model." }), off]
      : !on ? [el("p", { textContent: "Starting…" })] : [
        el("p", { textContent: "Open VR CAD on the headset, on the same Wi-Fi, and enter this code:" }),
        el("div", { class: "code", textContent: `${code.slice(0, 3)} ${code.slice(3)}` }),
        el("p", { class: "hint", textContent: `If it does not find this laptop, type ${addresses.join(" or ") || "its address"}.` }),
        off,
      ]));
  }

  private receive(message: Message): void {
    const { app } = this;
    switch (message.t) {
      case "connected":
        this.connected = true;
        this.lastState = "";
        void headsetToolbar().then((toolbar) => {
          this.link!.send({ t: "toolbar", ...toolbar });
          this.sendModel();
          this.sendState();
          this.sendSketch();
        });
        break;
      case "disconnected":
        this.connected = false;
        break;
      case "command":
        if (COMMANDS.has(String(message.name))) void app.command(String(message.name));
        break;
      case "select": {
        const [, kind, number] = /^(Face|Edge)(\d+)$/.exec(String(message.part ?? "")) ?? [];
        app.pick(message.id === BODY && kind ? { kind: kind === "Face" ? "face" : "edge", index: Number(number) - 1 } : null, !!message.add);
        break;
      }
      case "sketch": {
        const { action, x, y, reach } = message;
        if (action !== "move" && action !== "down" && action !== "up" && action !== "leave") break;
        if (![x, y, reach].every((v) => typeof v === "number" && Number.isFinite(v)) || !((reach as number) > 0)) break;
        app.sketchPointer(action, [x as number, y as number], reach as number);
        break;
      }
      case "dimension": {
        const { id, prop, value } = message;
        if (typeof value !== "number" || !Number.isFinite(value)) break;
        // Repeated taps on + are one step to undo.
        app.store.update((d) => setDimension(d, String(id), String(prop), value), `${id} ${prop}`);
        break;
      }
    }
  }

  sendModel(): void {
    const mesh = this.app.result?.mesh;
    if (!this.connected || !mesh) return;
    if (mesh.indices.length) this.link!.sendMesh(packMesh(this.app.store.doc.name, COLOR, mesh));
    else this.link!.send({ t: "remove", id: BODY });
    this.link!.send({ t: "scene_done" });
  }

  /** Sends the open sketch, or that there is none. Many changes at once go as one. */
  sendSketch(): void {
    if (!this.connected || this.sketchWaiting) return;
    this.sketchWaiting = true;
    setTimeout(() => {
      this.sketchWaiting = false;
      const { app } = this;
      const { sketching, result } = app;
      if (!sketching) this.link!.send({ t: "sketch", id: null });
      else if (result?.sketchOf === sketching.id && result.frame) {
        const { origin: o, x, y, z } = result.frame;
        this.link!.send({
          t: "sketch", id: sketching.id, extent: app.sketchExtent(), ...sketching.editor.view(),
          matrix: [x[0], y[0], z[0], o[0], x[1], y[1], z[1], o[1], x[2], y[2], z[2], o[2], 0, 0, 0, 1],
        });
      }
    }, 8);
  }

  sendState(): void {
    if (!this.connected) return;
    const { app } = this;
    const f = app.selected;
    const parts = [...app.picks.faces].map((i) => `Face${i + 1}`)
      .concat([...app.picks.edges].map((i) => `Edge${i + 1}`));
    const state = {
      t: "state",
      document: app.store.doc.name,
      selection: parts.length ? [{ id: BODY, parts }] : [],
      feature: f ? { id: f.id, label: f.name, dimensions: dimensionsOf(app.store.doc, f, app.result?.scope ?? {}, app.sketching?.editor.dimension?.id) } : null,
      enabled: [...COMMANDS.keys()].filter((name) => app.enabled(name)),
      typing: typing(),
      sketching: !!app.sketching,
      active: app.activeCommand,
      hint: app.sketchHint,
    };
    const text = JSON.stringify(state);
    if (text === this.lastState) return;
    this.lastState = text;
    this.link!.send(state);
  }
}
