import { evaluate, references, type Scope } from "./expr";
import { newId } from "./ids";
import type { CadDocument, Feature, FeatureType, GeoRef, Parameter, Expr } from "./types";

export function emptyDocument(name = "Untitled"): CadDocument {
  return { version: 1, name, units: "mm", parameters: [], features: [], rollback: null };
}

/** A small starter part so the app opens on something interesting. */
export function sampleDocument(): CadDocument {
  const doc = emptyDocument("Bracket");
  doc.parameters = [
    { id: newId("p"), name: "width", expr: 60 },
    { id: newId("p"), name: "depth", expr: 40 },
    { id: newId("p"), name: "thickness", expr: 8 },
    { id: newId("p"), name: "hole", expr: "depth / 5" },
  ];
  doc.features = [
    {
      id: newId(), name: "Base", type: "extrude", plane: "XY", offset: 0, center: [0, 0],
      profile: { kind: "rect", width: "width", height: "depth", cornerRadius: 0 },
      distance: "thickness", op: "new",
    },
    { id: newId(), name: "Round corners", type: "fillet", radius: 6, edges: "vertical" },
    {
      id: newId(), name: "Boss", type: "extrude", plane: "XY", offset: "thickness", center: [0, 0],
      profile: { kind: "circle", radius: "hole * 1.6" },
      distance: 12, op: "join",
    },
    {
      id: newId(), name: "Bore", type: "extrude", plane: "XY", offset: 0, center: [0, 0],
      profile: { kind: "circle", radius: "hole / 2" },
      distance: 40, op: "cut",
    },
    {
      id: newId(), name: "Mount slots", type: "extrude", plane: "XY", offset: 0, center: ["width / 2 - 9", 0],
      profile: { kind: "slot", length: 12, width: 5 },
      distance: "thickness", op: "cut",
    },
  ];
  return doc;
}

export function createFeature(type: FeatureType, index: number): Feature {
  const id = newId();
  const n = index + 1;
  switch (type) {
    case "extrude":
      return {
        id, name: `Extrude ${n}`, type, plane: "XY", offset: 0, center: [0, 0],
        profile: { kind: "rect", width: 20, height: 20, cornerRadius: 0 },
        distance: 10, op: index === 0 ? "new" : "join",
      };
    case "revolve":
      return {
        id, name: `Revolve ${n}`, type, plane: "XZ",
        profile: { kind: "rect", width: 5, height: 20, cornerRadius: 0 },
        axisOffset: 10, angle: 360, op: index === 0 ? "new" : "join",
      };
    case "fillet":
      return { id, name: `Fillet ${n}`, type, radius: 1, edges: "all" };
    case "chamfer":
      return { id, name: `Chamfer ${n}`, type, distance: 1, edges: "top" };
    case "shell":
      return { id, name: `Shell ${n}`, type, thickness: 1, openFace: "top" };
  }
}

/** What the user picked on the model before adding a feature. */
export interface Picks {
  faces: GeoRef[];
  edges: GeoRef[];
}

/** Points a new feature at what was picked. */
export function applyPicks(f: Feature, picks: Picks): void {
  if ((f.type === "fillet" || f.type === "chamfer") && picks.edges.length) f.edges = { picks: picks.edges };
  const face = picks.faces[0];
  if (!face) return;
  if ((f.type === "extrude" || f.type === "revolve") && face.kind === "PLANE") {
    f.plane = { face };
    // Sketches on a face look outwards, so a cut has to go the other way.
    if (f.type === "extrude" && f.op === "cut" && typeof f.distance === "number") f.distance = -Math.abs(f.distance);
  }
  if (f.type === "shell") f.openFace = { face };
}

export interface ParamResult {
  scope: Scope;
  errors: Record<string, string>;
}

/** Resolve parameters in dependency order; reports cycles and bad expressions per parameter id. */
export function resolveParameters(params: Parameter[]): ParamResult {
  const scope: Scope = {};
  const errors: Record<string, string> = {};
  const byName = new Map(params.map((p) => [p.name, p]));
  const state = new Map<string, "visiting" | "done">();

  const visit = (p: Parameter): boolean => {
    const s = state.get(p.name);
    if (s === "done") return p.name in scope;
    if (s === "visiting") { errors[p.id] = "Circular reference"; return false; }
    state.set(p.name, "visiting");
    try {
      if (typeof p.expr === "string") {
        for (const ref of references(p.expr)) {
          const dep = byName.get(ref);
          if (dep && !visit(dep)) throw new Error(errors[p.id] ?? `Depends on invalid '${ref}'`);
        }
      }
      scope[p.name] = evaluate(p.expr, scope);
      return true;
    } catch (e) {
      errors[p.id] = (e as Error).message;
      return false;
    } finally {
      state.set(p.name, "done");
    }
  };
  params.forEach(visit);
  return { scope, errors };
}

export function isValidParamName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !["pi", "e"].includes(name) && !RESERVED_NAMES.has(name);
}

export function parseExprInput(text: string): Expr {
  const t = text.trim();
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? parseFloat(t) : t;
}

export function serialize(doc: CadDocument): string {
  return JSON.stringify(doc, null, 2);
}

export function deserialize(json: string): CadDocument {
  const d = JSON.parse(json);
  if (d?.version !== 1 || !Array.isArray(d.features) || !Array.isArray(d.parameters)) {
    throw new Error("Not a VR CAD document");
  }
  d.rollback ??= null;
  return d as CadDocument;
}

/** Rename a parameter and rewrite every expression that references it. */
export function renameParameter(doc: CadDocument, oldName: string, newName: string): void {
  const re = new RegExp(`\\b${oldName}\\b(?!\\s*\\()`, "g");
  const fix = (e: Expr): Expr => (typeof e === "string" ? e.replace(re, newName) : e);
  const walk = (o: unknown): void => {
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) {
      if (k === "id" || k === "name" || k === "type" || k === "kind") continue;
      if (typeof v === "string") (o as Record<string, Expr>)[k] = fix(v);
      else walk(v);
    }
  };
  for (const p of doc.parameters) {
    if (p.name === oldName) p.name = newName;
    p.expr = fix(p.expr);
  }
  // Enum fields ("XY", "cut", ...) can't collide: those words are reserved parameter names.
  doc.features.forEach(walk);
}

export const RESERVED_NAMES = new Set([
  "XY", "XZ", "YZ", "new", "join", "cut", "intersect", "all", "vertical", "top", "bottom",
  "circular", "rect", "circle", "polygon", "slot", "sketch", "extrude", "revolve", "fillet", "chamfer", "shell",
]);
