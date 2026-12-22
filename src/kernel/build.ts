// Evaluates a feature tree into B-rep geometry with OpenCascade (via replicad).
// Pure with respect to the document: same document -> same shape. Runs in the
// worker in the browser and directly in Node for tests.
import * as R from "replicad";
import type { Shape3D, Drawing, PlaneName } from "replicad";
import { evaluate, type Scope } from "../model/expr";
import { resolveParameters } from "../model/document";
import type { CadDocument, Feature, Profile, Expr, EdgeRule, EdgeSelector, BooleanOp, Plane } from "../model/types";
import { areasOf, looseEnds, type Loop } from "../sketch/profile";
import type { SketchSolver } from "../sketch/solve";
import { findEdges, findFace, surfaceKey } from "./refs";

let solver: SketchSolver | null = null;
/** Drawn sketches need the solver, which loads separately. */
export const setSolver = (loaded: SketchSolver) => { solver = loaded; };

export interface FeatureStatus {
  id: string;
  ok: boolean;
  error?: string;
  warning?: string;
  ms: number;
}

/** Where a sketch lies: its origin and axes in the body's space. */
export interface Frame { origin: Vec; x: Vec; y: Vec; z: Vec }
type Vec = [number, number, number];

export interface BuildResult {
  shape: Shape3D | null;
  status: FeatureStatus[];
  paramErrors: Record<string, string>;
  scope: Scope;
  /** Which feature first made each surface of the body, by `surfaceKey`. */
  owners: Map<string, string>;
  /** The plane of the sketch that was asked for. */
  frame: Frame | null;
  ms: number;
}

const val = (e: Expr, scope: Scope, what: string): number => {
  try {
    return evaluate(e, scope);
  } catch (err) {
    throw new Error(`${what}: ${(err as Error).message}`);
  }
};

const pos = (e: Expr, scope: Scope, what: string): number => {
  const v = val(e, scope, what);
  if (!(v > 0)) throw new Error(`${what} must be > 0 (got ${v})`);
  return v;
};

function drawLoop(loop: Loop): R.Blueprint {
  let drawing: Drawing;
  if ("circle" in loop) drawing = R.drawCircle(loop.circle.r).translate(loop.center);
  else {
    const pen = R.draw(loop.from);
    loop.sides.forEach(({ to, via }, i) => {
      // Ends exactly where it began, so that nothing has to close a tiny gap.
      const end = i === loop.sides.length - 1 ? loop.from : to;
      if (via) pen.threePointsArcTo(end, via);
      else pen.lineTo(end);
    });
    drawing = pen.close();
  }
  return drawing.blueprint;
}

export function drawProfile(p: Profile, scope: Scope): Drawing {
  switch (p.kind) {
    case "rect": {
      const w = pos(p.width, scope, "Width");
      const h = pos(p.height, scope, "Height");
      const r = val(p.cornerRadius, scope, "Corner radius");
      if (r < 0) throw new Error("Corner radius must be >= 0");
      if (r * 2 >= Math.min(w, h)) throw new Error("Corner radius too large for rectangle");
      return r > 0 ? R.drawRoundedRectangle(w, h, r) : R.drawRectangle(w, h);
    }
    case "circle":
      return R.drawCircle(pos(p.radius, scope, "Radius"));
    case "polygon": {
      const n = Math.round(val(p.sides, scope, "Sides"));
      if (n < 3 || n > 64) throw new Error("Sides must be between 3 and 64");
      return R.drawPolysides(pos(p.radius, scope, "Radius"), n);
    }
    case "slot": {
      const len = pos(p.length, scope, "Length");
      const w = pos(p.width, scope, "Width");
      if (len <= w) throw new Error("Slot length must exceed width");
      const a = (len - w) / 2;
      const r = w / 2;
      return R.draw([-a, -r]).hLineTo(a).tangentArc(0, 2 * r).hLineTo(-a).tangentArc(0, -2 * r).close();
    }
    case "sketch": {
      if (!solver) throw new Error("The sketch solver is not loaded");
      const areas = areasOf(solver.solve(p.sketch, scope).sketch).map(({ outer, holes }) =>
        holes.length ? new R.CompoundBlueprint([outer, ...holes].map(drawLoop)) : drawLoop(outer));
      return new R.Drawing(areas.length === 1 ? areas[0] : new R.Blueprints(areas));
    }
  }
}

/** Says when part of a drawn sketch is left out because it is not closed. */
const looseWarning = (p: Profile) =>
  p.kind === "sketch" && looseEnds(p.sketch).length ? "Some lines are not closed and were left out" : undefined;

function combine(base: Shape3D | null, tool: Shape3D, op: BooleanOp): Shape3D {
  if (op === "new" || !base) {
    if (op === "cut" || op === "intersect") throw new Error(`Nothing to ${op} — add a body first`);
    return tool;
  }
  switch (op) {
    case "join": return base.fuse(tool);
    case "cut": return base.cut(tool);
    case "intersect": return base.intersect(tool);
  }
}

function edgeFilter(sel: EdgeRule, shape: Shape3D) {
  const [[, , zmin], [, , zmax]] = shape.boundingBox.bounds;
  return (e: R.EdgeFinder) => {
    switch (sel) {
      case "all": return e;
      case "vertical": return e.inDirection("Z");
      case "top": return e.inPlane("XY", zmax);
      case "bottom": return e.inPlane("XY", zmin);
      case "circular": return e.ofCurveType("CIRCLE");
    }
  };
}

/**
 * Fillet/chamfer that degrades gracefully: OCCT fails the whole operation if any
 * single edge can't be blended (seams, tangent edges, too-large radius). On
 * failure we retry edge by edge and keep the ones that work.
 */
export function blend(
  body: Shape3D, kind: "fillet" | "chamfer", size: number, sel: EdgeSelector,
): { shape: Shape3D; warning?: string } {
  const run = (filter: R.FinderFunction<R.EdgeFinder, R.AnyShape>) =>
    kind === "fillet" ? body.fillet(size, filter) : body.chamfer(size, filter);
  const edges = typeof sel === "string"
    ? body.findEdges(edgeFilter(sel, body) as R.FinderFunction<R.EdgeFinder, R.AnyShape>)
    : findEdges(body, sel.picks);
  if (edges.length === 0) throw new Error("No edges match this selection");
  try {
    return { shape: run((e) => e.inList(edges)) };
  } catch {
    const good = edges.filter((edge) => {
      try { run((e) => e.inList([edge])).delete(); return true; } catch { return false; }
    });
    if (good.length === 0) throw new Error(`Could not ${kind} any of ${edges.length} edges (edges may be smooth/tangent, or the size is too large)`);
    const shape = run((e) => e.inList(good));
    return { shape, warning: `${edges.length - good.length} of ${edges.length} edges skipped (smooth/tangent or too small)` };
  }
}

function requireBody(shape: Shape3D | null, what: string): Shape3D {
  if (!shape) throw new Error(`${what} needs an existing body`);
  return shape;
}

/** A named plane, or the plane of a picked face with its normal outwards. */
function sketchPlane(plane: Plane, offset: number, body: Shape3D | null): R.Plane {
  if (typeof plane === "string") return R.createNamedPlane(plane as PlaneName, offset);
  const face = findFace(requireBody(body, "A sketch on a face"), plane.face);
  if (face.geomType !== "PLANE") throw new Error("Sketches need a flat face");
  const normal = face.normalAt().normalized();
  const [x, y, z] = normal.toTuple();
  // Keep the sketch upright: its X axis stays level.
  const xDir: [number, number, number] = Math.abs(z) > 0.999 ? [1, 0, 0] : [-y, x, 0];
  // The middle of the outline, which stays in place when the face gets holes.
  // outerWire() deletes the face it is called on.
  const [low, high] = face.clone().outerWire().boundingBox.bounds;
  const center = face.center.toTuple();
  const middle = center.map((_, i) => (low[i] + high[i]) / 2);
  // A slanted face can miss the middle of its box; go back along the normal.
  const lift = (center[0] - middle[0]) * x + (center[1] - middle[1]) * y + (center[2] - middle[2]) * z;
  const c = [middle[0] + x * lift, middle[1] + y * lift, middle[2] + z * lift];
  return new R.Plane([c[0] + x * offset, c[1] + y * offset, c[2] + z * offset], xDir, [x, y, z]);
}

function frameOf(f: Feature, body: Shape3D | null, scope: Scope): Frame {
  if (f.type !== "extrude" && f.type !== "revolve") throw new Error("This feature has no sketch");
  const [offset, dx, dy] = f.type === "extrude"
    ? [val(f.offset, scope, "Offset"), val(f.center[0], scope, "Center X"), val(f.center[1], scope, "Center Y")]
    : [0, val(f.axisOffset, scope, "Axis offset"), 0];
  const plane = sketchPlane(f.plane, offset, body);
  const [x, y, z] = [plane.xDir, plane.yDir, plane.zDir].map((v) => v.toTuple() as Vec);
  const o = plane.origin.toTuple();
  return { origin: [0, 1, 2].map((i) => o[i] + x[i] * dx + y[i] * dy) as Vec, x, y, z };
}

type Applied = Shape3D | { shape: Shape3D; warning?: string };

function applyFeature(f: Feature, shape: Shape3D | null, scope: Scope): Applied {
  switch (f.type) {
    case "extrude": {
      const d = val(f.distance, scope, "Distance");
      if (d === 0) throw new Error("Distance must not be 0");
      const [cx, cy] = [val(f.center[0], scope, "Center X"), val(f.center[1], scope, "Center Y")];
      const tool = drawProfile(f.profile, scope)
        .translate(cx, cy)
        .sketchOnPlane(sketchPlane(f.plane, val(f.offset, scope, "Offset"), shape))
        .extrude(d) as Shape3D;
      return { shape: combine(shape, tool, f.op), warning: looseWarning(f.profile) };
    }
    case "revolve": {
      const off = val(f.axisOffset, scope, "Axis offset");
      const angle = val(f.angle, scope, "Angle");
      if (!(angle > 0 && angle <= 360)) throw new Error("Angle must be in (0, 360]");
      const drawing = drawProfile(f.profile, scope);
      const [[xmin]] = drawing.boundingBox.bounds;
      if (xmin + off < -1e-9) throw new Error("Profile crosses the revolve axis");
      const plane = sketchPlane(f.plane, 0, shape);
      const sketch = drawing.translate(off, 0).sketchOnPlane(plane) as R.Sketch;
      // Revolve around the sketch plane's local Y axis through the plane origin.
      const tool = sketch.revolve(plane.yDir.toTuple(), { origin: plane.origin.toTuple(), angle }) as Shape3D;
      return { shape: combine(shape, tool, f.op), warning: looseWarning(f.profile) };
    }
    case "fillet": {
      const body = requireBody(shape, "Fillet");
      return blend(body, "fillet", pos(f.radius, scope, "Radius"), f.edges);
    }
    case "chamfer": {
      const body = requireBody(shape, "Chamfer");
      return blend(body, "chamfer", pos(f.distance, scope, "Distance"), f.edges);
    }
    case "shell": {
      const body = requireBody(shape, "Shell");
      const thickness = pos(f.thickness, scope, "Thickness");
      if (typeof f.openFace !== "string") {
        const open = findFace(body, f.openFace.face);
        return body.shell(thickness, (face) => face.inList([open]));
      }
      const [[, , zmin], [, , zmax]] = body.boundingBox.bounds;
      const z = f.openFace === "top" ? zmax : zmin;
      return body.shell(thickness, (face) => face.inPlane("XY", z));
    }
  }
}

function friendly(err: unknown): string {
  if (err instanceof Error) return err.message;
  // OCCT throws raw WebAssembly exceptions with no message.
  return "Geometry kernel could not compute this feature (try smaller values)";
}

/** With `sketchOf`, stops before that feature and tells where its sketch lies. */
export function buildDocument(doc: CadDocument, sketchOf?: string): BuildResult {
  const t0 = performance.now();
  const { scope, errors: paramErrors } = resolveParameters(doc.parameters);
  const status: FeatureStatus[] = [];
  const owners = new Map<string, string>();
  let shape: Shape3D | null = null;
  let frame: Frame | null = null;
  const sketched = doc.features.findIndex((f) => f.id === sketchOf);
  const last = sketched >= 0 ? sketched - 1 : doc.rollback ?? doc.features.length - 1;

  doc.features.forEach((f, i) => {
    const t = performance.now();
    if (i === sketched) {
      try {
        frame = frameOf(f, shape, scope);
        status.push({ id: f.id, ok: true, ms: 0 });
      } catch (err) {
        status.push({ id: f.id, ok: false, error: friendly(err), ms: 0 });
      }
      return;
    }
    if (i > last || f.suppressed) {
      status.push({ id: f.id, ok: true, ms: 0 });
      return;
    }
    try {
      const out = applyFeature(f, shape, scope);
      const res = "shape" in out ? out : { shape: out, warning: undefined };
      shape = res.shape;
      for (const face of shape.faces) {
        const key = surfaceKey(face);
        if (!owners.has(key)) owners.set(key, f.id);
      }
      status.push({ id: f.id, ok: true, warning: res.warning, ms: performance.now() - t });
    } catch (err) {
      // Failed features are skipped so downstream features still evaluate.
      status.push({ id: f.id, ok: false, error: friendly(err), ms: performance.now() - t });
    }
  });

  return { shape, status, owners, frame, paramErrors, scope, ms: performance.now() - t0 };
}
