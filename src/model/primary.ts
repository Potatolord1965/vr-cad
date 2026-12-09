// The "primary value" of a feature: the single dimension a user most often tweaks.
// Used by the VR thumbstick editor and keyboard nudging. When the value is a bare
// parameter reference, the parameter is edited instead so design intent is kept.
import { evaluate, type Scope } from "./expr";
import type { CadDocument, Feature, Expr } from "./types";

export interface PrimaryValue {
  label: string;
  value: number;
  step: number;
  min: number;
  max: number;
  /** Where edits go. */
  target: { kind: "feature"; featureId: string } | { kind: "param"; paramId: string; name: string };
}

const SPECS: Record<Feature["type"], { key: string; label: string; step: number; min: number; max: number }> = {
  extrude: { key: "distance", label: "Distance", step: 1, min: -1000, max: 1000 },
  revolve: { key: "angle", label: "Angle", step: 5, min: 1, max: 360 },
  fillet: { key: "radius", label: "Radius", step: 0.25, min: 0.05, max: 200 },
  chamfer: { key: "distance", label: "Distance", step: 0.25, min: 0.05, max: 200 },
  shell: { key: "thickness", label: "Thickness", step: 0.25, min: 0.05, max: 100 },
};

export function getPrimary(doc: CadDocument, f: Feature, scope: Scope): PrimaryValue | null {
  const spec = SPECS[f.type];
  const expr = (f as unknown as Record<string, Expr>)[spec.key];
  if (typeof expr === "number") {
    return { label: spec.label, value: expr, step: spec.step, min: spec.min, max: spec.max, target: { kind: "feature", featureId: f.id } };
  }
  const name = expr.trim();
  const param = doc.parameters.find((p) => p.name === name);
  if (param && typeof param.expr === "number") {
    return { label: `${spec.label} (${name})`, value: param.expr, step: spec.step, min: spec.min, max: spec.max, target: { kind: "param", paramId: param.id, name } };
  }
  // A computed expression: show it but it can't be nudged.
  try {
    return { label: `${spec.label} = ${name}`, value: evaluate(expr, scope), step: 0, min: 0, max: 0, target: { kind: "feature", featureId: f.id } };
  } catch {
    return null;
  }
}

export function setPrimary(draft: CadDocument, pv: PrimaryValue, value: number): void {
  const v = Math.round(Math.min(pv.max, Math.max(pv.min, value)) * 1000) / 1000;
  if (pv.target.kind === "param") {
    const { paramId } = pv.target;
    const p = draft.parameters.find((x) => x.id === paramId);
    if (p) p.expr = v;
    return;
  }
  const { featureId } = pv.target;
  const f = draft.features.find((x) => x.id === featureId);
  if (!f) return;
  (f as unknown as Record<string, Expr>)[SPECS[f.type].key] = v;
}
