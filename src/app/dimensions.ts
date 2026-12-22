// The numbers of a feature that the headset's forearm toolbar can change.
import { evaluate, type Scope } from "../model/expr";
import type { CadDocument, Expr, Feature } from "../model/types";
import { fieldsFor, type Field } from "./fields";

export interface Dimension {
  name: string;
  value: number;
  unit: string;
  /** Computed from other values, so it cannot be set. */
  locked: boolean;
}

type ExprField = Extract<Field, { kind: "expr" }>;

/** What people change most comes first. */
const FIRST: Record<Feature["type"], string> = {
  extrude: "Distance", revolve: "Angle °", fillet: "Radius", chamfer: "Distance", shell: "Thickness",
};

const exprFields = (f: Feature) => fieldsFor(f).filter((x): x is ExprField => x.kind === "expr");
const nameOf = (field: ExprField) => field.label.replace(" °", "");

/** The parameter behind a field that is nothing but its name. */
const parameterOf = (doc: CadDocument, expr: Expr) =>
  typeof expr === "string" ? doc.parameters.find((p) => p.name === expr.trim()) : undefined;

/** `rule` is the dimension selected in the open sketch, which goes first. */
export function dimensionsOf(doc: CadDocument, f: Feature, scope: Scope, rule?: number): Dimension[] {
  const fields = exprFields(f);
  const first = (x: ExprField) => (rule === undefined ? x.label === FIRST[f.type] : x.rule === rule);
  fields.sort((a, b) => Number(first(b)) - Number(first(a)));
  return fields.flatMap((field) => {
    const expr = field.get(f);
    const source = parameterOf(doc, expr)?.expr ?? expr;
    try {
      return [{
        name: nameOf(field),
        value: evaluate(expr, scope),
        unit: field.label.endsWith("°") ? "°" : field.label === "Sides" ? "" : "mm",
        locked: typeof source !== "number",
      }];
    } catch {
      return [];
    }
  });
}

/** Sets a dimension, or the parameter it shows, so the design intent stays. */
export function setDimension(draft: CadDocument, featureId: string, name: string, value: number): void {
  const f = draft.features.find((x) => x.id === featureId);
  const field = f && exprFields(f).find((x) => nameOf(x) === name);
  if (!f || !field) return;
  const rounded = Math.round(value * 1000) / 1000;
  const expr = field.get(f);
  const parameter = parameterOf(draft, expr);
  if (typeof expr === "number") field.set(f, rounded);
  else if (typeof parameter?.expr === "number") parameter.expr = rounded;
}
