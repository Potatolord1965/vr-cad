// Solves sketches with PlaneGCS, the constraint solver of FreeCAD's sketcher.
import {
  Algorithm, DebugMode, GcsWrapper, init_planegcs_module, SolveStatus, type Constraint, type SketchPrimitive,
} from "@salusoft89/planegcs";
import { evaluate, type Scope } from "../model/expr";
import type { Sketch, SketchRule } from "../model/types";
import {
  angleEnds, at, curveOf, DIMENSIONS, dist, isDimension, isPoint, ORIGIN, pointsOf, radiusOf, sharedEnd, sweepOf,
  X_AXIS, Y_AXIS, type Vec2,
} from "./geometry";

/** Where the pointer pulls things. Rules win over pulls. */
export interface Pull {
  points?: { id: number; to: Vec2 }[];
  radius?: { id: number; r: number };
}

export interface Solution {
  /** The sketch with its points where the rules want them. */
  sketch: Sketch;
  /** How many ways are left in which the sketch can still move. */
  freedom: number;
  /** Rules that say what others say already. */
  redundant: number[];
}

export class SketchError extends Error {
  constructor(message: string, readonly rules: number[] = []) { super(message); }
}

type Rule = Constraint extends infer C ? (C extends Constraint ? Omit<C, "id"> : never) : never;

/** A rule in the solver's words. */
function translate(s: Sketch, rule: SketchRule, value: number): Rule {
  const [first, second] = rule.of;
  const [a, b] = [curveOf(s, first), curveOf(s, second)];
  const [p, q] = [String(first), String(second)];
  const wrong = () => new SketchError(`The rule "${rule.type}" does not fit what it is about`, [rule.id]);
  switch (rule.type) {
    case "horizontal":
      return second === undefined ? { type: "horizontal_l", l_id: p } : { type: "horizontal_pp", p1_id: p, p2_id: q };
    case "vertical":
      return second === undefined ? { type: "vertical_l", l_id: p } : { type: "vertical_pp", p1_id: p, p2_id: q };
    case "parallel": return { type: "parallel", l1_id: p, l2_id: q };
    case "perpendicular": return { type: "perpendicular_ll", l1_id: p, l2_id: q };
    case "equal":
      if (!a || !b) throw wrong();
      if (a.type === "line") return { type: "equal_length", l1_id: p, l2_id: q };
      if (a.type === "circle") {
        return b.type === "circle" ? { type: "equal_radius_cc", c1_id: p, c2_id: q } : { type: "equal_radius_ca", c1_id: p, a2_id: q };
      }
      return b.type === "circle" ? { type: "equal_radius_ca", c1_id: q, a2_id: p } : { type: "equal_radius_aa", a1_id: p, a2_id: q };
    case "tangent": {
      if (!a || !b) throw wrong();
      if (a.type === "line" && b.type === "line") throw wrong();
      if (a.type !== "line" && b.type === "line") return translate(s, { ...rule, of: [second, first] }, value);
      const shared = sharedEnd(a, b);
      if (shared !== undefined && b.type === "arc") {
        // At a common end, touching means that the radius there stands on the line, or that both radii line up.
        // The general rule has no clear direction to improve in at such a spot.
        return a.type === "line"
          ? { type: "perpendicular_pppp", l1p1_id: String(b.c), l1p2_id: String(shared), l2p1_id: String(a.a), l2p2_id: String(a.b) }
          : { type: "point_on_line_ppp", p_id: String(shared), lp1_id: String((a as typeof b).c), lp2_id: String(b.c) };
      }
      if (a.type === "line") {
        return b.type === "circle" ? { type: "tangent_lc", l_id: p, c_id: q } : { type: "tangent_la", l_id: p, a_id: q };
      }
      if (a.type === "circle") {
        return b.type === "circle" ? { type: "tangent_cc", c1_id: p, c2_id: q } : { type: "tangent_ca", c_id: p, a_id: q };
      }
      return b.type === "circle" ? { type: "tangent_ca", c_id: q, a_id: p } : { type: "tangent_aa", a1_id: p, a2_id: q };
    }
    case "on":
      if (!b) throw wrong();
      if (b.type === "line") return { type: "point_on_line_pl", p_id: p, l_id: q };
      return b.type === "circle" ? { type: "point_on_circle", p_id: p, c_id: q } : { type: "point_on_arc", p_id: p, a_id: q };
    case "length": {
      if (isPoint(s, first)) return { type: "p2p_distance", p1_id: p, p2_id: q, distance: value };
      if (a?.type !== "line") throw wrong();
      return { type: "p2p_distance", p1_id: String(a.a), p2_id: String(a.b), distance: value };
    }
    case "distance": return { type: "p2l_distance", p_id: p, l_id: q, distance: value };
    case "radius": return a?.type === "arc" ? { type: "arc_radius", a_id: p, radius: value } : { type: "circle_radius", c_id: p, radius: value };
    case "diameter": return a?.type === "arc" ? { type: "arc_diameter", a_id: p, diameter: value } : { type: "circle_diameter", c_id: p, diameter: value };
    case "angle": {
      const ends = angleEnds(s, rule.of)?.map(String);
      if (!ends) throw wrong();
      return {
        type: "l2l_angle_pppp", l1p1_id: ends[0], l1p2_id: ends[1], l2p1_id: ends[2], l2p2_id: ends[3],
        angle: (value * Math.PI) / 180,
      };
    }
    case "fixed": throw wrong(); // handled with the points
  }
}

function valueOf(rule: SketchRule, scope: Scope): number {
  if (!isDimension(rule)) return 0;
  const name = DIMENSIONS[rule.type as keyof typeof DIMENSIONS];
  let value: number;
  try {
    value = evaluate(rule.value ?? 0, scope);
  } catch (error) {
    throw new SketchError(`${name}: ${(error as Error).message}`, [rule.id]);
  }
  if (!(value > 0)) throw new SketchError(`${name} must be > 0 (got ${value})`, [rule.id]);
  if (rule.type === "angle" && value >= 180) throw new SketchError("Angle must be less than 180", [rule.id]);
  return value;
}

export class SketchSolver {
  private constructor(private gcs: GcsWrapper) {}

  static async load(wasmUrl?: string): Promise<SketchSolver> {
    const module = await init_planegcs_module(wasmUrl ? { locateFile: () => wasmUrl } : undefined);
    const gcs = new GcsWrapper(new module.GcsSystem());
    gcs.debug_mode = DebugMode.NoDebug; // it prints otherwise
    return new SketchSolver(gcs);
  }

  solve(sketch: Sketch, scope: Scope, pull: Pull = {}): Solution {
    const { gcs } = this;
    const fixed = new Set(sketch.rules.filter((r) => r.type === "fixed").flatMap((r) => r.of));
    const primitives: SketchPrimitive[] = [ORIGIN, X_AXIS, Y_AXIS].map((id) => {
      const [x, y] = at(sketch, id);
      return { id: `at${id}`, type: "point", x, y, fixed: true };
    });
    // The axes' far points must not be mistaken for the axes themselves.
    primitives[0].id = String(ORIGIN);
    for (const id of [X_AXIS, Y_AXIS]) primitives.push({ id: String(id), type: "line", p1_id: String(ORIGIN), p2_id: `at${id}` });
    for (const p of sketch.points) primitives.push({ id: String(p.id), type: "point", x: p.x, y: p.y, fixed: fixed.has(p.id) });
    for (const c of sketch.curves) {
      const id = String(c.id);
      if (c.type === "line") primitives.push({ id, type: "line", p1_id: String(c.a), p2_id: String(c.b) });
      else if (c.type === "circle") primitives.push({ id, type: "circle", c_id: String(c.c), radius: c.r });
      else {
        const { start, sweep } = sweepOf(sketch, c);
        primitives.push({
          id, type: "arc", c_id: String(c.c), start_id: String(c.a), end_id: String(c.b),
          radius: radiusOf(sketch, c), start_angle: start, end_angle: start + sweep,
        }, { id: `ends${id}`, type: "arc_rules", a_id: id });
      }
    }
    for (const rule of sketch.rules) {
      if (rule.type !== "fixed") primitives.push({ id: String(rule.id), ...translate(sketch, rule, valueOf(rule, scope)) } as SketchPrimitive);
    }
    for (const { id, to } of pull.points ?? []) {
      primitives.push(
        { id: `pullx${id}`, type: "coordinate_x", p_id: String(id), x: to[0], temporary: true },
        { id: `pully${id}`, type: "coordinate_y", p_id: String(id), y: to[1], temporary: true },
      );
    }
    if (pull.radius) {
      primitives.push({ id: "pullr", type: "circle_radius", c_id: String(pull.radius.id), radius: pull.radius.r, temporary: true });
    }

    gcs.clear_data();
    try {
      gcs.push_primitives_and_params(primitives);
      let status = gcs.solve(Algorithm.DogLeg);
      const numbers = (ids: string[]) => ids.map(Number).filter(Number.isFinite);
      const conflicts = numbers(gcs.get_gcs_conflicting_constraints());
      if (conflicts.length) throw new SketchError("Some rules of the sketch contradict each other", conflicts);
      if (status > SolveStatus.Converged) status = gcs.solve(Algorithm.LevenbergMarquardt);
      if (status > SolveStatus.Converged) throw new SketchError("The sketch cannot have these dimensions");
      const redundant = numbers(gcs.get_gcs_redundant_constraints());
      const freedom = gcs.gcs.dof();
      gcs.apply_solution();
      const solved = structuredClone(sketch);
      for (const p of solved.points) {
        const { x, y } = gcs.sketch_index.get_sketch_point(String(p.id));
        [p.x, p.y] = [x, y];
      }
      for (const c of solved.curves) {
        if (c.type === "circle") c.r = gcs.sketch_index.get_sketch_circle(String(c.id)).radius;
      }
      this.check(solved);
      return { sketch: solved, freedom, redundant };
    } finally {
      gcs.clear_data();
    }
  }

  /** The solver may shrink something to nothing to please a rule. */
  private check(s: Sketch): void {
    for (const c of s.curves) {
      const size = c.type === "line" ? dist(at(s, c.a), at(s, c.b)) : radiusOf(s, c);
      if (!(size > 1e-4) || pointsOf(c).some((p) => !at(s, p).every(Number.isFinite)) || (c.type === "circle" && c.r <= 0)) {
        throw new SketchError("The sketch cannot have these dimensions");
      }
    }
  }
}
