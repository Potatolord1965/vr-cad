// Declarative property-editor schema per feature type.
import type { Expr, Feature, Profile, SketchRule } from "../model/types";
import { DIMENSIONS, emptySketch, isDimension } from "../sketch/geometry";

export type Field =
  /** `rule` is set for a dimension of a drawn sketch. */
  | { kind: "expr"; label: string; rule?: number; get: (f: Feature) => Expr; set: (f: Feature, v: Expr) => void }
  | { kind: "select"; label: string; options: [string, string][]; get: (f: Feature) => string; set: (f: Feature, v: string) => void }
  | { kind: "heading"; label: string };

export const PROFILE_DEFAULTS: Record<Profile["kind"], Profile> = {
  rect: { kind: "rect", width: 20, height: 20, cornerRadius: 0 },
  circle: { kind: "circle", radius: 10 },
  polygon: { kind: "polygon", sides: 6, radius: 10 },
  slot: { kind: "slot", length: 30, width: 8 },
  sketch: { kind: "sketch", sketch: emptySketch() },
};

type WithProfile = Feature & { profile: Profile };

const prop = <K extends string>(key: K, label: string): Field => ({
  kind: "expr", label,
  get: (f) => (f as unknown as Record<K, Expr>)[key],
  set: (f, v) => { (f as unknown as Record<K, Expr>)[key] = v; },
});

const profProp = (key: string, label: string): Field => ({
  kind: "expr", label,
  get: (f) => ((f as WithProfile).profile as unknown as Record<string, Expr>)[key],
  set: (f, v) => { ((f as WithProfile).profile as unknown as Record<string, Expr>)[key] = v; },
});

/** Stands for a picked face or edges in a list of choices. */
const PICKED = "picked";

function select(key: string, label: string, options: [string, string][], f: Feature): Field {
  const now = (f as unknown as Record<string, unknown>)[key];
  const picks = now && typeof now === "object" ? (now as { picks?: unknown[] }).picks : undefined;
  const picked: [string, string][] = typeof now !== "object" ? []
    : [[PICKED, !picks ? "Picked face" : picks.length === 1 ? "1 picked edge" : `${picks.length} picked edges`]];
  return {
    kind: "select", label, options: [...picked, ...options],
    get: (x) => {
      const value = (x as unknown as Record<string, unknown>)[key];
      return typeof value === "string" ? value : PICKED;
    },
    set: (x, v) => { if (v !== PICKED) (x as unknown as Record<string, unknown>)[key] = v; },
  };
}

const OPS: [string, string][] = [["new", "New body"], ["join", "Join"], ["cut", "Cut"], ["intersect", "Intersect"]];
const PLANES: [string, string][] = [["XY", "XY (top)"], ["XZ", "XZ (front)"], ["YZ", "YZ (right)"]];
const EDGES: [string, string][] = [["all", "All edges"], ["vertical", "Vertical edges"], ["top", "Top edges"], ["bottom", "Bottom edges"], ["circular", "Circular edges"]];

function profileFields(p: Profile): Field[] {
  const kind: Field = {
    kind: "select", label: "Shape",
    options: [["rect", "Rectangle"], ["circle", "Circle"], ["polygon", "Polygon"], ["slot", "Slot"], ["sketch", "Drawn"]],
    get: (f) => (f as WithProfile).profile.kind,
    set: (f, v) => {
      (f as WithProfile).profile = structuredClone(PROFILE_DEFAULTS[v as Profile["kind"]]);
      // A drawn shape turns around the Y axis it is drawn beside.
      if (v === "sketch" && f.type === "revolve") f.axisOffset = 0;
    },
  };
  switch (p.kind) {
    case "rect": return [kind, profProp("width", "Width"), profProp("height", "Height"), profProp("cornerRadius", "Corner radius")];
    case "circle": return [kind, profProp("radius", "Radius")];
    case "polygon": return [kind, profProp("sides", "Sides"), profProp("radius", "Radius")];
    case "slot": return [kind, profProp("length", "Length"), profProp("width", "Width")];
    case "sketch": return [kind, ...p.sketch.rules.filter(isDimension).map(ruleField)];
  }
}

/** A dimension in a drawn sketch, such as "Length 2". */
function ruleField({ id, type }: SketchRule, index: number): Field {
  const rule = (f: Feature) => {
    const { profile } = f as WithProfile;
    return profile.kind === "sketch" ? profile.sketch.rules.find((r) => r.id === id) : undefined;
  };
  const label = `${DIMENSIONS[type as keyof typeof DIMENSIONS]} ${index + 1}`;
  return {
    kind: "expr", label: type === "angle" ? `${label} °` : label, rule: id,
    get: (f) => rule(f)?.value ?? 0,
    set: (f, v) => { const r = rule(f); if (r) r.value = v; },
  };
}

export function fieldsFor(f: Feature): Field[] {
  switch (f.type) {
    case "extrude":
      return [
        select("op", "Operation", OPS, f),
        { kind: "heading", label: "Sketch" },
        select("plane", "Plane", PLANES, f),
        prop("offset", "Plane offset"),
        { kind: "expr", label: "Center X", get: (x) => (x as typeof f).center[0], set: (x, v) => { (x as typeof f).center[0] = v; } },
        { kind: "expr", label: "Center Y", get: (x) => (x as typeof f).center[1], set: (x, v) => { (x as typeof f).center[1] = v; } },
        ...profileFields(f.profile),
        { kind: "heading", label: "Extent" },
        prop("distance", "Distance"),
      ];
    case "revolve":
      return [
        select("op", "Operation", OPS, f),
        { kind: "heading", label: "Sketch" },
        select("plane", "Plane", PLANES, f),
        ...profileFields(f.profile),
        { kind: "heading", label: "Revolution" },
        prop("axisOffset", "Axis offset"),
        prop("angle", "Angle °"),
      ];
    case "fillet":
      return [prop("radius", "Radius"), select("edges", "Edges", EDGES, f)];
    case "chamfer":
      return [prop("distance", "Distance"), select("edges", "Edges", EDGES, f)];
    case "shell":
      return [prop("thickness", "Thickness"), select("openFace", "Open face", [["top", "Top"], ["bottom", "Bottom"]], f)];
  }
}

export const ICONS: Record<Feature["type"], string> = {
  extrude: "▮", revolve: "◎", fillet: "◜", chamfer: "◸", shell: "▢",
};
