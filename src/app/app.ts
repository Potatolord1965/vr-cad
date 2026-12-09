import { DocumentStore } from "../model/store";
import {
  createFeature, sampleDocument, emptyDocument, serialize, deserialize, parseExprInput,
  isValidParamName, renameParameter,
} from "../model/document";
import { evaluate } from "../model/expr";
import { newId } from "../model/ids";
import { getPrimary, setPrimary } from "../model/primary";
import type { CadDocument, Expr, Feature, FeatureType } from "../model/types";
import { KernelClient } from "../kernel/client";
import type { RebuildResult } from "../kernel/worker";
import { Viewport } from "./viewport";
import { fieldsFor, ICONS } from "./fields";
import { XrSession, type XrBridge } from "../xr/xrSession";

const STORAGE_KEY = "vrcad.document";
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props;
  Object.assign(e, rest);
  if (cls) e.className = cls;
  e.append(...children);
  return e;
}

const exprText = (e: Expr) => String(e);

export class App {
  store: DocumentStore;
  kernel = new KernelClient();
  viewport: Viewport;
  xr: XrSession;
  selectedId: string | null = null;
  result: RebuildResult | null = null;
  busy = false;
  private firstMesh = true;
  private nudgeAcc = 0;

  constructor() {
    this.store = new DocumentStore(this.loadSaved() ?? sampleDocument());
    this.viewport = new Viewport($("#viewport"));
    this.xr = new XrSession(this.viewport, this.bridge());

    this.kernel.onResult = (r) => this.onResult(r);
    this.kernel.onError = (e) => this.setStatus(`Kernel error: ${String(e)}`, true);
    this.kernel.onBusy = (b) => { this.busy = b; this.renderStatus(); };

    this.store.subscribe((doc) => {
      this.kernel.request(doc, this.nudgeAcc !== 0 ? "draft" : "fine");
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
    void XrSession.isSupported().then((ok) => { $<HTMLButtonElement>("#enter-vr").disabled = !ok; });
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
    this.renderPanels();
  }

  addFeature(type: FeatureType) {
    const doc = this.store.doc;
    const at = doc.rollback === null ? doc.features.length : doc.rollback + 1;
    const f = createFeature(type, at);
    this.store.update((d) => {
      d.features.splice(at, 0, f);
      if (d.rollback !== null) d.rollback = at;
    });
    this.select(f.id);
  }

  updateFeature(id: string, mutate: (f: Feature) => void) {
    this.store.update((d) => {
      const f = d.features.find((x) => x.id === id);
      if (f) mutate(f);
    });
  }

  private onResult(r: RebuildResult) {
    this.result = r;
    this.viewport.setMesh(r.mesh);
    if (this.firstMesh && r.mesh.bounds) {
      this.firstMesh = false;
      $("#loading").remove();
      this.viewport.fit();
    }
    this.renderPanels();
  }

  // ---------- VR bridge ----------

  private bridge(): XrBridge {
    return {
      hudState: () => {
        const doc = this.store.doc;
        const st = new Map(this.result?.status.map((s) => [s.id, s]));
        const f = this.selected;
        const pv = f && this.result ? getPrimary(doc, f, this.result.scope) : null;
        return {
          title: doc.name,
          busy: this.busy,
          features: doc.features.map((x) => ({
            name: x.name, type: x.type, ok: st.get(x.id)?.ok ?? true,
            selected: x.id === this.selectedId, suppressed: !!x.suppressed,
          })),
          valueLabel: pv?.label ?? (f ? "" : "Press A to select a feature"),
          value: pv ? `${+pv.value.toFixed(2)} mm` : "",
          editable: !!pv && pv.step > 0,
        };
      },
      selectRelative: (delta) => {
        const fs = this.store.doc.features;
        if (!fs.length) return;
        const i = fs.findIndex((f) => f.id === this.selectedId);
        const n = i < 0 ? (delta > 0 ? 0 : fs.length - 1) : (i + delta + fs.length) % fs.length;
        this.select(fs[n].id);
      },
      nudge: (amount) => {
        const f = this.selected;
        if (!f || !this.result) return false;
        const pv = getPrimary(this.store.doc, f, this.result.scope);
        if (!pv || pv.step === 0) return false;
        // Accumulate and snap to whole steps so values stay tidy.
        this.nudgeAcc += amount;
        const steps = Math.trunc(this.nudgeAcc);
        if (steps === 0) return true;
        this.nudgeAcc -= steps;
        const key = `nudge-${f.id}`;
        this.store.update((d) => setPrimary(d, pv, pv.value + steps * pv.step), key);
        return true;
      },
      endNudge: () => {
        this.nudgeAcc = 0;
        this.kernel.request(this.store.doc, "fine");
      },
      undo: () => this.store.undo(),
      redo: () => this.store.redo(),
      toggleSuppress: () => {
        const f = this.selected;
        if (f) this.updateFeature(f.id, (x) => { x.suppressed = !x.suppressed; });
      },
    };
  }

  // ---------- commands ----------

  private bindToolbar() {
    document.querySelectorAll<HTMLButtonElement>("[data-add]").forEach((b) =>
      b.addEventListener("click", () => this.addFeature(b.dataset.add as FeatureType)));
    document.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((b) =>
      b.addEventListener("click", () => this.viewport.setView(b.dataset.view as "iso")));
    document.querySelectorAll<HTMLButtonElement>("[data-cmd]").forEach((b) =>
      b.addEventListener("click", () => this.command(b.dataset.cmd!)));
    $("#enter-vr").addEventListener("click", () =>
      this.xr.enter().catch((e) => this.setStatus(`Could not start VR: ${e}`, true)));
    $<HTMLInputElement>("#file-input").addEventListener("change", async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        this.store.replace(deserialize(await file.text()));
        this.selectedId = null;
        this.firstMesh = true;
      } catch (err) {
        this.setStatus(`Open failed: ${(err as Error).message}`, true);
      }
      (e.target as HTMLInputElement).value = "";
    });
  }

  private async command(cmd: string) {
    const doc = this.store.doc;
    switch (cmd) {
      case "new":
        if (doc.features.length && !confirm("Start a new document? Unsaved changes are lost.")) return;
        this.store.replace(emptyDocument());
        this.selectedId = null;
        this.firstMesh = true;
        break;
      case "open": $("#file-input").click(); break;
      case "save": this.download(new Blob([serialize(doc)], { type: "application/json" }), `${doc.name}.vrcad.json`); break;
      case "undo": this.store.undo(); break;
      case "redo": this.store.redo(); break;
      case "export-step":
      case "export-stl": {
        const fmt = cmd === "export-step" ? "step" : "stl";
        const blob = await this.kernel.exportFile(fmt);
        if (blob) this.download(blob, `${doc.name}.${fmt}`);
        else this.setStatus("Nothing to export", true);
        break;
      }
      case "add-param": {
        const names = new Set(doc.parameters.map((p) => p.name));
        let i = 1;
        while (names.has(`p${i}`)) i++;
        this.store.update((d) => d.parameters.push({ id: newId("p"), name: `p${i}`, expr: 10 }));
        break;
      }
    }
  }

  private download(blob: Blob, name: string) {
    const a = el("a", { href: URL.createObjectURL(blob), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  private bindKeys() {
    window.addEventListener("keydown", (e) => {
      const typing = (e.target as HTMLElement).matches("input, select, textarea");
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? this.store.redo() : this.store.undo(); }
      else if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); this.store.redo(); }
      else if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); void this.command("save"); }
      else if (!typing && (e.key === "Delete" || e.key === "Backspace") && this.selectedId) {
        const id = this.selectedId;
        this.store.update((d) => { d.features = d.features.filter((f) => f.id !== id); d.rollback = null; });
        this.select(null);
      } else if (!typing && e.key === "f") this.viewport.fit();
    });
  }

  // ---------- rendering ----------

  private renderPanels() {
    this.renderParams();
    this.renderTree();
    this.renderProps();
    this.renderStatus();
  }

  private exprInput(value: Expr, onCommit: (v: Expr) => void, check?: (v: Expr) => string | null) {
    const input = el("input", { value: exprText(value), spellcheck: false });
    const commit = () => {
      const v = parseExprInput(input.value);
      if (input.value.trim() === "") { input.value = exprText(value); return; }
      if (v !== value) onCommit(v);
    };
    input.addEventListener("change", commit);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") input.blur(); if (e.key === "Escape") { input.value = exprText(value); input.blur(); } });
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
        btn("✕", "Delete", () => { this.store.update((d) => { d.features.splice(i, 1); d.rollback = null; }); if (this.selectedId === f.id) this.select(null); }),
      );
      const li = el("li", {}, icon, name, mark, acts);
      li.classList.toggle("selected", f.id === this.selectedId);
      li.classList.toggle("suppressed", !!f.suppressed);
      li.classList.toggle("rolled", i > lastIdx);
      li.addEventListener("click", () => this.select(f.id));
      name.addEventListener("dblclick", () => {
        const n = prompt("Rename feature", f.name);
        if (n?.trim()) this.updateFeature(f.id, (x) => { x.name = n.trim(); });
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
    if (!f) { box.append(el("p", { class: "hint", textContent: "Select a feature." })); return; }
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
