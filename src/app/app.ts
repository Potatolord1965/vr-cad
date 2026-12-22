import { DocumentStore } from "../model/store";
import {
  applyPicks, createFeature, sampleDocument, emptyDocument, serialize, deserialize, parseExprInput,
  isValidParamName, renameParameter,
} from "../model/document";
import { evaluate } from "../model/expr";
import { newId } from "../model/ids";
import type { CadDocument, Expr, Feature } from "../model/types";
import { KernelClient } from "../kernel/client";
import type { RebuildResult } from "../kernel/worker";
import { COMMANDS, FIXED, GROUPS, type Command } from "./commands";
import { $, askText, confirmed, el } from "./dom";
import { fieldsFor, ICONS, PROFILE_DEFAULTS } from "./fields";
import { fileName, openDocument, saveDocument, writeOut } from "./files";
import { Headset } from "./headset";
import { Viewport, type Pick, type PickSet } from "./viewport";

const STORAGE_KEY = "vrcad.document";
const SAVED_AS_KEY = "vrcad.savedAs";
/** Takes over what was typed, as leaving the field does. */
const finishTyping = () => (document.activeElement as HTMLElement | null)?.blur();
const noPicks = (): PickSet => ({ faces: new Set(), edges: new Set() });

const exprText = (e: Expr) => String(e);

export class App {
  store: DocumentStore;
  kernel = new KernelClient();
  viewport: Viewport;
  selectedId: string | null = null;
  result: RebuildResult | null = null;
  busy = false;
  /** Faces and edges picked on the model, by their number in the mesh. */
  picks: PickSet = noPicks();
  private headset: Headset;
  private firstMesh = true;
  /** The document as last saved or opened, to notice unsaved changes. */
  private savedDoc: CadDocument | null = null;

  constructor() {
    this.store = new DocumentStore(this.loadSaved() ?? sampleDocument());
    this.viewport = new Viewport($("#viewport"));
    this.viewport.onPick = (pick, add) => this.pick(pick, add);
    this.headset = new Headset(this);

    this.kernel.onResult = (r) => this.onResult(r);
    this.kernel.onError = (e) => this.setStatus(`Kernel error: ${String(e)}`, true);
    this.kernel.onBusy = (b) => { this.busy = b; this.renderStatus(); };

    this.store.subscribe((doc) => {
      this.kernel.request(doc);
      localStorage.setItem(STORAGE_KEY, serialize(doc));
      this.renderPanels();
    });

    this.bindToolbar();
    this.bindKeys();
    this.renderPanels();

    void this.kernel.init().then((ms) => {
      console.info(`OCCT ready in ${ms.toFixed(0)} ms`);
      this.kernel.request(this.store.doc);
    });
  }

  // ---------- data ----------

  private loadSaved(): CadDocument | null {
    try {
      const s = localStorage.getItem(STORAGE_KEY);
      return s ? deserialize(s) : null;
    } catch {
      return null;
    }
  }

  get selected(): Feature | undefined {
    return this.store.doc.features.find((f) => f.id === this.selectedId);
  }

  select(id: string | null) {
    this.selectedId = id;
    this.setPicks(noPicks());
  }

  private setPicks(picks: PickSet) {
    this.picks = picks;
    this.viewport.setSelection(picks);
    this.renderPanels();
  }

  /** A click on the model, here or in the headset. Selects the feature behind it too. */
  pick(pick: Pick | null, add: boolean) {
    finishTyping();
    const mesh = this.result?.mesh;
    if (!pick || !mesh) {
      if (!add) this.select(null);
      return;
    }
    const picks = add ? { faces: new Set(this.picks.faces), edges: new Set(this.picks.edges) } : noPicks();
    const set = pick.kind === "face" ? picks.faces : picks.edges;
    if (!mesh[pick.kind === "face" ? "faces" : "edges"][pick.index]) return;
    if (add && set.has(pick.index)) set.delete(pick.index);
    else set.add(pick.index);

    // An edge belongs to the latest of the features beside it.
    const beside = pick.kind === "face" ? [mesh.faces[pick.index]]
      : mesh.faces.filter((f) => f.borders?.includes(pick.index));
    const order = this.store.doc.features.map((f) => f.id);
    const latest = Math.max(...beside.map((f) => order.indexOf(f.owner ?? "")));
    this.selectedId = order[latest] ?? null;
    this.setPicks(picks);
  }

  private addFeature({ type, op, shape }: NonNullable<Command["add"]>) {
    const doc = this.store.doc;
    const at = doc.rollback === null ? doc.features.length : doc.rollback + 1;
    const f = createFeature(type, at);
    if ((f.type === "extrude" || f.type === "revolve") && op) f.op = op;
    if (f.type === "extrude" && shape) f.profile = structuredClone(PROFILE_DEFAULTS[shape]);
    const mesh = this.result?.mesh;
    if (mesh) {
      applyPicks(f, {
        faces: [...this.picks.faces].map((i) => mesh.faces[i].ref),
        edges: [...this.picks.edges].map((i) => mesh.edges[i].ref),
      });
    }
    this.store.update((d) => {
      d.features.splice(at, 0, f);
      if (d.rollback !== null) d.rollback = at;
    });
    this.select(f.id);
  }

  private deleteFeature(id: string) {
    this.store.update((d) => { d.features = d.features.filter((f) => f.id !== id); d.rollback = null; });
    if (this.selectedId === id) this.select(null);
  }

  updateFeature(id: string, mutate: (f: Feature) => void) {
    this.store.update((d) => {
      const f = d.features.find((x) => x.id === id);
      if (f) mutate(f);
    });
  }

  private onResult(r: RebuildResult) {
    // Numbers only stay the same while the body keeps its shape.
    const old = this.result?.mesh;
    if (old?.faces.length !== r.mesh.faces.length || old.edges.length !== r.mesh.edges.length) this.picks = noPicks();
    this.result = r;
    this.viewport.setMesh(r.mesh);
    this.viewport.setSelection(this.picks);
    this.headset.sendModel();
    $("#loading")?.remove();
    if (this.firstMesh && r.mesh.bounds) {
      this.firstMesh = false;
      this.viewport.fit();
    }
    this.renderPanels();
  }

  // ---------- commands ----------

  private bindToolbar() {
    const button = (c: Command) => {
      const b = el("button", { class: "tool", title: c.tip }, el("img", { src: c.icon, alt: "" }), c.label);
      b.dataset.command = c.name;
      b.addEventListener("click", () => void this.command(c.name));
      return b;
    };
    for (const g of [{ title: "Edit", commands: FIXED }, ...GROUPS]) {
      $("#tools").append(el("div", { class: "group" },
        el("div", { class: "buttons" }, ...g.commands.map(button)), el("small", { textContent: g.title })));
    }
    $("#add-param").addEventListener("click", () => this.addParameter());
    const name = $<HTMLInputElement>("#name");
    name.addEventListener("change", () => {
      const text = name.value.trim();
      if (text) this.store.update((d) => { d.name = text; });
      else name.value = this.store.doc.name;
    });
  }

  enabled(name: string): boolean {
    const { add } = COMMANDS.get(name)!;
    const body = !!this.result?.mesh.indices.length;
    if (add) return body || (!add.op && (add.type === "extrude" || add.type === "revolve"));
    switch (name) {
      case "undo": return this.store.canUndo;
      case "redo": return this.store.canRedo;
      case "delete": case "suppress": return !!this.selected;
      case "export-step": case "export-stl": return body;
      default: return true;
    }
  }

  async command(name: string) {
    finishTyping();
    // The headset sees the buttons a moment late.
    if (!this.enabled(name) || document.querySelector("dialog")) return;
    const { add } = COMMANDS.get(name)!;
    try {
      if (add) this.addFeature(add);
      else if (name.startsWith("view-")) this.viewport.setView(name.slice(5) as "iso");
      else await this.run(name);
    } catch (e) {
      this.setStatus((e as Error).message, true);
    }
  }

  private async run(name: string) {
    const doc = this.store.doc;
    switch (name) {
      case "undo": this.store.undo(); break;
      case "redo": this.store.redo(); break;
      case "delete": this.deleteFeature(this.selectedId!); break;
      case "suppress": this.updateFeature(this.selectedId!, (f) => { f.suppressed = !f.suppressed; }); break;
      case "new":
        if (await this.mayDiscard()) this.replaceDocument(emptyDocument(), null);
        break;
      case "open": {
        if (!await this.mayDiscard()) return;
        const opened = await openDocument();
        if (opened) this.replaceDocument(opened.doc, opened.name);
        break;
      }
      case "save": {
        const saved = await saveDocument(doc, localStorage.getItem(SAVED_AS_KEY));
        if (!saved) return;
        this.savedDoc = doc;
        localStorage.setItem(SAVED_AS_KEY, saved.name);
        this.setStatus(`Saved ${saved.path}`);
        break;
      }
      case "export-step":
      case "export-stl": {
        const format = name === "export-step" ? "step" : "stl";
        const blob = await this.kernel.exportFile(format);
        if (!blob) throw new Error("Nothing to export");
        this.setStatus(`Saved ${await writeOut(`${fileName(doc.name)}.${format}`, blob)}`);
      }
    }
  }

  private async mayDiscard(): Promise<boolean> {
    const doc = this.store.doc;
    if (!doc.features.length || doc === this.savedDoc) return true;
    return confirmed("Discard changes?", `Changes to ${doc.name} that are not saved will be lost.`, "Discard");
  }

  private replaceDocument(doc: CadDocument, savedAs: string | null) {
    if (savedAs) localStorage.setItem(SAVED_AS_KEY, savedAs);
    else localStorage.removeItem(SAVED_AS_KEY);
    this.savedDoc = doc;
    this.firstMesh = true;
    this.selectedId = null;
    this.store.replace(doc);
    this.setPicks(noPicks());
  }

  private addParameter() {
    const names = new Set(this.store.doc.parameters.map((p) => p.name));
    let i = 1;
    while (names.has(`p${i}`)) i++;
    this.store.update((d) => d.parameters.push({ id: newId("p"), name: `p${i}`, expr: 10 }));
  }

  private bindKeys() {
    window.addEventListener("keydown", (e) => {
      if (document.querySelector("dialog")) return;
      const typing = (e.target as HTMLElement).matches("input, select, textarea");
      const mod = e.ctrlKey || e.metaKey;
      if (typing && e.key === "Enter") finishTyping();
      else if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? this.store.redo() : this.store.undo(); }
      else if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); this.store.redo(); }
      else if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); void this.command("save"); }
      else if (!typing && (e.key === "Delete" || e.key === "Backspace") && this.selectedId) {
        this.deleteFeature(this.selectedId);
      } else if (!typing && e.key === "f") this.viewport.fit();
    });
  }

  // ---------- rendering ----------

  private renderPanels() {
    this.renderParams();
    this.renderTree();
    this.renderProps();
    this.renderStatus();
    const name = $<HTMLInputElement>("#name");
    if (document.activeElement !== name) name.value = this.store.doc.name;
    document.querySelectorAll<HTMLButtonElement>("[data-command]").forEach((b) => {
      b.disabled = !this.enabled(b.dataset.command!);
    });
    this.headset.sendState();
  }

  private exprInput(value: Expr, onCommit: (v: Expr) => void, check?: (v: Expr) => string | null) {
    const input = el("input", { value: exprText(value), spellcheck: false });
    const commit = () => {
      const v = parseExprInput(input.value);
      if (input.value.trim() === "") { input.value = exprText(value); return; }
      if (v !== value) onCommit(v);
    };
    input.addEventListener("change", commit);
    input.addEventListener("keydown", (e) => { if (e.key === "Escape") { input.value = exprText(value); input.blur(); } });
    if (check) {
      const err = check(value);
      input.classList.toggle("invalid", !!err);
      if (err) input.title = err;
    }
    return input;
  }

  private renderParams() {
    const box = $("#params");
    if (box.contains(document.activeElement)) return; // don't clobber active typing
    box.replaceChildren();
    const doc = this.store.doc;
    const scope = this.result?.scope ?? {};
    const errs = this.result?.paramErrors ?? {};
    if (!doc.parameters.length) box.append(el("p", { class: "hint", textContent: "Named values you can use in any field, e.g. width / 2" }));
    for (const p of doc.parameters) {
      const name = el("input", { value: p.name, spellcheck: false });
      name.addEventListener("change", () => {
        const n = name.value.trim();
        if (n === p.name) return;
        if (!isValidParamName(n) || doc.parameters.some((q) => q.name === n)) {
          name.classList.add("invalid");
          name.title = "Invalid or duplicate name";
          return;
        }
        this.store.update((d) => renameParameter(d, p.name, n));
      });
      const expr = this.exprInput(p.expr, (v) => this.store.update((d) => {
        const q = d.parameters.find((x) => x.id === p.id);
        if (q) q.expr = v;
      }), () => errs[p.id] ?? null);
      const val = el("span", { class: "val" + (errs[p.id] ? " err" : ""), textContent: errs[p.id] ? "!" : p.name in scope ? String(+scope[p.name].toFixed(3)) : "", title: errs[p.id] ?? "" });
      const del = el("button", { class: "x", textContent: "✕", title: "Delete parameter" });
      del.addEventListener("click", () => this.store.update((d) => { d.parameters = d.parameters.filter((x) => x.id !== p.id); }));
      box.append(el("div", { class: "param" }, name, expr, val, del));
    }
  }

  private renderTree() {
    const list = $("#tree");
    list.replaceChildren();
    const doc = this.store.doc;
    const st = new Map(this.result?.status.map((s) => [s.id, s]));
    const lastIdx = doc.rollback ?? doc.features.length - 1;
    if (!doc.features.length) list.append(el("p", { class: "hint", textContent: "Add a feature from the toolbar. Start with Extrude." }));

    doc.features.forEach((f, i) => {
      const s = st.get(f.id);
      const icon = el("span", { class: "icon", textContent: ICONS[f.type], title: f.type });
      const name = el("span", { class: "name", textContent: f.name });
      const mark = s && !s.ok ? el("span", { class: "st-err", textContent: "✕", title: s.error ?? "" })
        : s?.warning ? el("span", { class: "st-warn", textContent: "⚠", title: s.warning }) : "";
      const btn = (label: string, title: string, fn: () => void) => {
        const b = el("button", { textContent: label, title });
        b.addEventListener("click", (e) => { e.stopPropagation(); fn(); });
        return b;
      };
      const acts = el("span", { class: "acts" },
        btn("↑", "Move up", () => this.store.update((d) => { if (i > 0) [d.features[i - 1], d.features[i]] = [d.features[i], d.features[i - 1]]; })),
        btn("↓", "Move down", () => this.store.update((d) => { if (i < d.features.length - 1) [d.features[i + 1], d.features[i]] = [d.features[i], d.features[i + 1]]; })),
        btn(f.suppressed ? "◌" : "●", f.suppressed ? "Unsuppress" : "Suppress", () => this.updateFeature(f.id, (x) => { x.suppressed = !x.suppressed; })),
        btn("⤓", "Roll back to here", () => this.store.update((d) => { d.rollback = i === d.features.length - 1 ? null : i; })),
        btn("✕", "Delete", () => this.deleteFeature(f.id)),
      );
      const li = el("li", {}, icon, name, mark, acts);
      li.classList.toggle("selected", f.id === this.selectedId);
      li.classList.toggle("suppressed", !!f.suppressed);
      li.classList.toggle("rolled", i > lastIdx);
      li.addEventListener("click", () => this.select(f.id));
      name.addEventListener("dblclick", async () => {
        const n = await askText("Rename feature", f.name, "Rename");
        if (n) this.updateFeature(f.id, (x) => { x.name = n; });
      });
      list.append(li);

      if (doc.rollback === i) {
        const bar = el("li", { class: "rollback-bar" }, "Rolled back · ", el("a", { href: "#", textContent: "roll forward" }));
        bar.querySelector("a")!.addEventListener("click", (e) => { e.preventDefault(); this.store.update((d) => { d.rollback = null; }); });
        list.append(bar);
      }
    });
  }

  private renderProps() {
    const box = $("#props");
    if (box.contains(document.activeElement)) return;
    box.replaceChildren();
    const f = this.selected;
    if (!f) { box.append(el("p", { class: "hint", textContent: "Select a feature here or on the model. Pick a face or edges first to add a feature there." })); return; }
    const s = this.result?.status.find((x) => x.id === f.id);
    const scope = this.result?.scope ?? {};

    const nameIn = el("input", { value: f.name });
    nameIn.addEventListener("change", () => nameIn.value.trim() && this.updateFeature(f.id, (x) => { x.name = nameIn.value.trim(); }));
    box.append(el("div", { class: "field" }, el("label", { textContent: "Name" }), nameIn));
    if (s && !s.ok) box.append(el("div", { class: "error", textContent: s.error ?? "Failed" }));
    if (s?.warning) box.append(el("div", { class: "warning", textContent: s.warning }));

    for (const field of fieldsFor(f)) {
      if (field.kind === "heading") { box.append(el("h3", { textContent: field.label })); continue; }
      const label = el("label", { textContent: field.label });
      if (field.kind === "select") {
        const sel = el("select");
        for (const [v, t] of field.options) sel.append(el("option", { value: v, textContent: t, selected: field.get(f) === v }));
        sel.addEventListener("change", () => this.updateFeature(f.id, (x) => field.set(x, sel.value)));
        box.append(el("div", { class: "field" }, label, sel));
      } else {
        const v = field.get(f);
        let evald = "";
        let err: string | null = null;
        try { if (typeof v === "string") evald = `= ${+evaluate(v, scope).toFixed(4)}`; } catch (e) { err = (e as Error).message; }
        const input = this.exprInput(v, (nv) => this.updateFeature(f.id, (x) => field.set(x, nv)), () => err);
        const row = el("div", { class: "field" }, label, input);
        if (evald || err) row.append(el("span", { class: "evald", textContent: err ?? evald }));
        box.append(row);
      }
    }
    box.append(el("p", { class: "hint", textContent: "Fields accept numbers or expressions using parameters, e.g. width/2 + 3." }));
  }

  private statusOverride: { text: string; err: boolean } | null = null;

  setStatus(text: string, err = false) {
    this.statusOverride = { text, err };
    this.renderStatus();
    setTimeout(() => { this.statusOverride = null; this.renderStatus(); }, 5000);
  }

  private renderStatus() {
    const bar = $("#status");
    const r = this.result;
    const parts: HTMLElement[] = [];
    if (this.statusOverride) parts.push(el("span", { class: this.statusOverride.err ? "err" : "", textContent: this.statusOverride.text }));
    if (this.busy) parts.push(el("span", { textContent: "Rebuilding…" }));
    if (r) {
      const fails = r.status.filter((s) => !s.ok).length;
      parts.push(el("span", { textContent: `Rebuild ${r.buildMs.toFixed(0)} ms · mesh ${r.meshMs.toFixed(0)} ms · ${(r.mesh.indices.length / 3).toLocaleString()} triangles` }));
      if (fails) parts.push(el("span", { class: "err", textContent: `${fails} feature${fails > 1 ? "s" : ""} failed` }));
    }
    parts.push(el("span", { textContent: "Units: mm" }));
    bar.replaceChildren(...parts);
  }
}
