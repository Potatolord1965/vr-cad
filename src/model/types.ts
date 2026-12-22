// Document model: a JSON feature tree with persistent IDs.
// Every feature is a pure description; geometry is rebuilt from it by the kernel.

export type Id = string;
/** A numeric value or an expression referencing parameters, e.g. "width / 2". */
export type Expr = number | string;

/**
 * A picked face or edge. OCCT renumbers faces and edges on every rebuild, so a
 * pick is remembered by what it looks like: the kind of curve or surface, its
 * direction, and its middle as a share (0..1) of the body's bounding box. That
 * follows the pick when dimensions change.
 */
export interface GeoRef {
  kind: string;
  at: [number, number, number];
  dir: [number, number, number];
}

export type PlaneName = "XY" | "XZ" | "YZ";
export type Plane = PlaneName | { face: GeoRef };

/**
 * A drawn sketch. Points, curves and rules share one series of ids, which are
 * numbers so that renaming a parameter never touches them. Three things exist
 * in every sketch without being listed: the origin (0) and the axes (-1, -2).
 * Positions are as last solved; building solves again, because a rule's value
 * may depend on parameters.
 */
export interface Sketch {
  nextId: number;
  points: SketchPoint[];
  curves: SketchCurve[];
  rules: SketchRule[];
}

export interface SketchPoint { id: number; x: number; y: number }

/** Curves that meet share the point. Construction curves only guide others. */
export type SketchCurve = { id: number; construction?: boolean } & (
  | { type: "line"; a: number; b: number }
  /** Counter-clockwise from a to b. */
  | { type: "arc"; c: number; a: number; b: number }
  | { type: "circle"; c: number; r: number }
);

export type SketchRuleType =
  | "horizontal" | "vertical" | "parallel" | "perpendicular" | "tangent" | "equal" | "on" | "fixed"
  | "length" | "distance" | "radius" | "diameter" | "angle";

export interface SketchRule {
  id: number;
  type: SketchRuleType;
  /** The points and curves it is about. */
  of: number[];
  /** For dimensions: millimetres or degrees. */
  value?: Expr;
}

export type Profile =
  | { kind: "rect"; width: Expr; height: Expr; cornerRadius: Expr }
  | { kind: "circle"; radius: Expr }
  | { kind: "polygon"; sides: Expr; radius: Expr }
  | { kind: "slot"; length: Expr; width: Expr }
  | { kind: "sketch"; sketch: Sketch };

export type BooleanOp = "new" | "join" | "cut" | "intersect";

/** Edges by rule, or picked one by one. */
export type EdgeRule = "all" | "vertical" | "top" | "bottom" | "circular";
export type EdgeSelector = EdgeRule | { picks: GeoRef[] };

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
  openFace: "top" | "bottom" | { face: GeoRef };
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
