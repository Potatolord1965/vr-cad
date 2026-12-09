// Document model: a JSON feature tree with persistent IDs.
// Every feature is a pure description; geometry is rebuilt from it by the kernel.

export type Id = string;
/** A numeric value or an expression referencing parameters, e.g. "width / 2". */
export type Expr = number | string;

export type Plane = "XY" | "XZ" | "YZ";

export type Profile =
  | { kind: "rect"; width: Expr; height: Expr; cornerRadius: Expr }
  | { kind: "circle"; radius: Expr }
  | { kind: "polygon"; sides: Expr; radius: Expr }
  | { kind: "slot"; length: Expr; width: Expr };

export type BooleanOp = "new" | "join" | "cut" | "intersect";

/** Semantic edge selection, stable across rebuilds (no topological naming). */
export type EdgeSelector = "all" | "vertical" | "top" | "bottom" | "circular";

export interface Parameter {
  id: Id;
  name: string;
  expr: Expr;
}

interface FeatureBase {
  id: Id;
  name: string;
  suppressed?: boolean;
}

export interface ExtrudeFeature extends FeatureBase {
  type: "extrude";
  plane: Plane;
  offset: Expr;
  center: [Expr, Expr];
  profile: Profile;
  distance: Expr;
  op: BooleanOp;
}

export interface RevolveFeature extends FeatureBase {
  type: "revolve";
  plane: Plane;
  /** Profile is revolved around the plane's local Y axis, placed at x = axisOffset. */
  profile: Profile;
  axisOffset: Expr;
  angle: Expr;
  op: BooleanOp;
}

export interface FilletFeature extends FeatureBase {
  type: "fillet";
  radius: Expr;
  edges: EdgeSelector;
}

export interface ChamferFeature extends FeatureBase {
  type: "chamfer";
  distance: Expr;
  edges: EdgeSelector;
}

export interface ShellFeature extends FeatureBase {
  type: "shell";
  thickness: Expr;
  /** Face removed to open the shell. */
  openFace: "top" | "bottom";
}

export type Feature =
  | ExtrudeFeature
  | RevolveFeature
  | FilletFeature
  | ChamferFeature
  | ShellFeature;

export type FeatureType = Feature["type"];

export interface CadDocument {
  version: 1;
  name: string;
  units: "mm";
  parameters: Parameter[];
  features: Feature[];
  /** Index after which features are rolled back (not evaluated). null = all. */
  rollback: number | null;
}
