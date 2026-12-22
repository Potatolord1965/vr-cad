// Drawing and changing a sketch with a pointer. The window and the headset
// both send pointer events here and draw what `view()` describes, so a tool
// works the same in both.
import { evaluate, type Scope } from "../model/expr";
import type { Sketch, SketchCurve, SketchRule, SketchRuleType } from "../model/types";
import {
  addCurve, addPoint, addRule, angleEnds, at, cross, curveOf, dist, emptySketch, isDimension, isPoint, mergePoints,
  middle, middleOf, nearestOn, onCircle, ORIGIN, outline, pointById, pointsOf, radiusOf, removeItems, sub,
  X_AXIS, Y_AXIS, type Arc, type Circle, type Line, type Vec2,
} from "./geometry";
import { looseEnds } from "./profile";
import { recognize } from "./recognize";
import type { Pull, SketchSolver } from "./solve";

export const TOOLS = ["select", "pen", "line", "arc", "circle", "rect"] as const;
export type Tool = (typeof TOOLS)[number];

export const CONSTRAINTS = [
  "dimension", "horizontal", "vertical", "parallel", "perpendicular", "equal", "tangent", "join", "fix",
] as const;
export type ConstraintCommand = (typeof CONSTRAINTS)[number];

/** Where the sketch lives and what it needs from there. */
export interface EditorHost {
  sketch(): Sketch;
  store(sketch: Sketch): void;
  scope(): Scope;
  /** Something other than the stored sketch changed: selection, preview, hint. */
  changed(): void;
}

/** What to draw. Coordinates are flat lists of x and y, in millimetres on the sketch's plane. */
export interface SketchView {
  curves: { points: number[]; color: string; width: number }[];
  dots: { x: number; y: number; color: string }[];
  labels: { x: number; y: number; text: string; color: string }[];
}

const COLORS = {
  free: "#f2f5f8", settled: "#7ee787", construction: "#7f97b8", xAxis: "#a8505a", yAxis: "#4c8f58",
  selected: "#4aa3ff", hover: "#ffd84d", loose: "#ff7b72", rule: "#9aa7b5", dimension: "#ffb454",
};

const HINTS: Record<Tool, string> = {
  select: "Click to select, drag to move",
  pen: "Draw freehand. It turns into lines, arcs and circles",
  line: "Click or drag from one end to the other",
  arc: "Click both ends, then a spot on the arc",
  circle: "Click the centre, then the edge",
  rect: "Click two opposite corners, or drag",
};

/** Lines this close to level, upright or square are meant to be. */
const STRAIGHTEN = { line: (4 * Math.PI) / 180, pen: (10 * Math.PI) / 180 };

/** A place for the pointer: on a point or curve that is there, or free. */
interface Spot { at: Vec2; point?: number; curve?: number }

interface Guess { type: SketchRuleType; of: number[] }

const RULE_MARKS: Partial<Record<SketchRuleType, string>> = {
  horizontal: "H", vertical: "V", parallel: "//", perpendicular: "90°", equal: "=", tangent: "T", on: "×", fixed: "F",
};

const flat = (points: Vec2[]) => points.flatMap(([x, y]) => [Math.round(x * 1e3) / 1e3, Math.round(y * 1e3) / 1e3]);
const isRound = (c: SketchCurve): c is Arc | Circle => c.type !== "line";

/** The largest of 1, 2, 5, 10, 20… (or their fractions) that is no larger than `size`. */
export function niceStep(size: number): number {
  const ten = 10 ** Math.floor(Math.log10(size));
  return ten * (size / ten >= 5 ? 5 : size / ten >= 2 ? 2 : 1);
}

/** How far a line is from level (0) and from upright (1), in radians. */
function tilt(a: Vec2, b: Vec2): [number, number] {
  const [x, y] = sub(b, a).map(Math.abs);
  return [Math.atan2(y, x), Math.atan2(x, y)];
}

export class SketchEditor {
  tool: Tool = "pen";
  selection = new Set<number>();
  /** Says what went wrong with the last action, or null. */
  problem: string | null = null;
  freedom = 0;

  private hover: number | null = null;
  private cursor: Spot | null = null;
  /** Spots placed so far with the current tool. */
  private placed: Spot[] = [];
  private stroke: Vec2[] | null = null;
  private pressed: { at: Vec2; hit: number | null; fresh: boolean } | null = null;
  /** The sketch while something is dragged. */
  private dragged: Sketch | null = null;
  private reach = 1;
  private lastSeen: Sketch | null = null;
  /** The stored sketch as its rules and the parameters shape it now. */
  private solved: Sketch | null = null;

  constructor(private solver: SketchSolver, private host: EditorHost) {
    this.refresh();
    if (this.sketch.curves.length) this.tool = "select";
  }

  get sketch(): Sketch { return this.solved ?? this.host.sketch(); }

  get hint(): string {
    if (this.problem) return this.problem;
    const { tool, placed } = this;
    if (tool === "line" && placed.length) return "Click the next end. Click the same spot again to stop";
    if (tool === "arc" && placed.length) return placed.length === 1 ? "Click the other end" : "Click a spot on the arc";
    if (tool === "circle" && placed.length) return "Click the edge";
    if (tool === "rect" && placed.length) return "Click the opposite corner";
    const { curves } = this.sketch;
    if (tool === "select" && curves.length) {
      return `${HINTS.select}. ${this.freedom ? `${this.freedom} still free to move` : "Fully defined"}`;
    }
    return HINTS[tool];
  }

  /** The stored sketch changed, by this editor, undo or a dimension. */
  refresh(): void {
    const stored = this.host.sketch();
    if (stored === this.lastSeen) return;
    this.lastSeen = stored;
    this.solved = null;
    try {
      const { sketch, freedom } = this.solver.solve(stored, this.host.scope());
      [this.solved, this.freedom] = [sketch, freedom];
    } catch (error) {
      this.problem = (error as Error).message;
    }
    const s = this.sketch;
    const exists = (id: number) => isPoint(s, id) || !!curveOf(s, id) || s.rules.some((r) => r.id === id);
    this.selection = new Set([...this.selection].filter(exists));
    if (this.hover !== null && !exists(this.hover)) this.hover = null;
    this.placed = this.placed.filter((p) => (p.point === undefined || exists(p.point)) && (p.curve === undefined || exists(p.curve)));
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    this.stop();
  }

  /** Ends what is half drawn. False if there was nothing to end. */
  stop(): boolean {
    const busy = !!(this.placed.length || this.stroke || this.dragged);
    this.placed = [];
    this.stroke = this.pressed = this.dragged = this.problem = null;
    this.host.changed();
    return busy;
  }

  // ---------- pointer ----------

  /** `reach` is how close, in millimetres, the pointer has to come to something to mean it. */
  pointer(action: "move" | "down" | "up", to: Vec2, reach: number): void {
    this.reach = reach;
    if (action === "down") this.problem = null;
    if (this.tool === "select") this.selectPointer(action, to);
    else if (this.tool === "pen") this.penPointer(action, to);
    else this.drawPointer(action, to);
    this.host.changed();
  }

  leave(): void {
    if (this.pressed || this.stroke) return;
    this.hover = this.cursor = null;
    this.host.changed();
  }

  private spot(to: Vec2): Spot {
    const s = this.sketch;
    let best: { id: number; gap: number } | null = null;
    for (const id of [ORIGIN, ...s.points.map((p) => p.id)]) {
      const gap = dist(at(s, id), to);
      if (gap < this.reach && (!best || gap < best.gap)) best = { id, gap };
    }
    if (best) return { at: at(s, best.id), point: best.id };
    const curve = this.curveAt(to);
    if (curve !== null) return { at: nearestOn(s, curveOf(s, curve)!, to), curve };
    const step = niceStep(this.reach);
    return { at: to.map((v) => Math.round(Math.round(v / step) * step * 1e6) / 1e6) as Vec2 };
  }

  private curveAt(to: Vec2): number | null {
    const s = this.sketch;
    let best: { id: number; gap: number } | null = null;
    // Axes come last: a line drawn on an axis is meant rather than the axis.
    for (const c of [...s.curves, curveOf(s, X_AXIS)!, curveOf(s, Y_AXIS)!]) {
      const gap = dist(nearestOn(s, c, to), to);
      if (gap < this.reach * (c.id < 0 ? 0.6 : 0.8) && (!best || (c.id > 0 && gap < best.gap))) best = { id: c.id, gap };
    }
    return best?.id ?? null;
  }

  private hitAt(to: Vec2): number | null {
    let best: { id: number; gap: number } | null = null;
    for (const { id, x, y } of this.ruleLabels(this.sketch)) {
      const gap = dist([x, y], to);
      if (gap < this.reach && (!best || gap < best.gap)) best = { id, gap };
    }
    if (best) return best.id;
    const spot = this.spot(to);
    return spot.point ?? spot.curve ?? null;
  }

  private selectPointer(action: string, to: Vec2): void {
    if (action === "down") {
      this.pressed = { at: to, hit: this.hitAt(to), fresh: true };
      return;
    }
    if (!this.pressed) {
      this.hover = this.hitAt(to);
      return;
    }
    const { at: from, hit } = this.pressed;
    if (hit !== null && (this.dragged || dist(from, to) > this.reach * 0.7)) this.drag(hit, from, to);
    if (action !== "up") return;
    this.pressed = null;
    if (this.dragged) {
      const moved = this.dragged;
      this.dragged = null;
      this.host.store(moved);
    } else if (hit === null) this.selection.clear();
    else if (!this.selection.delete(hit)) this.selection.add(hit);
  }

  private drag(id: number, from: Vec2, to: Vec2): void {
    const s = this.sketch;
    const curve = curveOf(s, id);
    const pull: Pull = {};
    if (curve?.type === "circle") pull.radius = { id, r: Math.max(dist(at(s, curve.c), to), this.reach / 10) };
    else {
      const moving = curve ? pointsOf(curve) : [id];
      pull.points = moving.filter((p) => pointById(s, p)).map((p) => {
        const [x, y] = at(s, p);
        return { id: p, to: [x + to[0] - from[0], y + to[1] - from[1]] };
      });
      if (!pull.points.length) return;
    }
    try {
      this.dragged = this.solver.solve(s, this.host.scope(), pull).sketch;
    } catch { /* stays where the rules last allowed it */ }
  }

  private penPointer(action: string, to: Vec2): void {
    this.cursor = { at: to };
    if (action === "down") this.stroke = [to];
    else if (this.stroke) {
      this.stroke.push(to);
      if (action === "up") {
        const stroke = this.stroke;
        this.stroke = null;
        this.addStroke(stroke);
      }
    }
  }

  private drawPointer(action: string, to: Vec2): void {
    const spot = this.aligned(this.spot(to));
    this.cursor = spot;
    if (action === "down") {
      this.pressed = { at: to, hit: null, fresh: !this.placed.length };
      this.place(spot);
    } else if (action === "up") {
      // Pressing at one end and letting go at the other is as good as two clicks.
      if (this.pressed?.fresh && this.placed.length === 1 && dist(this.pressed.at, to) > this.reach * 1.5) this.place(spot);
      this.pressed = null;
    }
  }

  /** Straightens a line that is nearly level or upright, unless it ends on something. */
  private aligned(spot: Spot): Spot {
    const [start] = this.placed;
    if (this.tool !== "line" || !start || spot.point !== undefined || spot.curve !== undefined) return spot;
    const [level, upright] = tilt(start.at, spot.at);
    if (level < STRAIGHTEN.line) return { at: [spot.at[0], start.at[1]] };
    if (upright < STRAIGHTEN.line) return { at: [start.at[0], spot.at[1]] };
    return spot;
  }

  private place(spot: Spot): void {
    const { placed } = this;
    const last = placed.at(-1);
    if (last && this.tool !== "arc" && dist(last.at, spot.at) < 1e-6) { this.placed = []; return; }
    if (last && this.tool === "arc" && dist(last.at, spot.at) < 1e-6) return;
    placed.push(spot);
    if (placed.length < (this.tool === "arc" ? 3 : 2)) return;
    this.placed = [];
    const [a, b, via] = placed;
    const s = structuredClone(this.sketch);
    switch (this.tool) {
      case "line": this.addLine(s, a, b); break;
      case "rect": this.addRectangle(s, a, b); break;
      case "circle": this.addCircle(s, a, b); break;
      case "arc": this.addArc(s, a, b, via); break;
    }
  }

  // ---------- drawing ----------

  /** Makes a spot a point of the sketch, bound to the curve it lies on. */
  private pointFor(s: Sketch, spot: Spot, guesses: Guess[]): number {
    if (spot.point !== undefined) return spot.point;
    const id = addPoint(s, spot.at);
    if (spot.curve !== undefined) guesses.push({ type: "on", of: [id, spot.curve] });
    return id;
  }

  private addLine(s: Sketch, from: Spot, to: Spot): void {
    const guesses: Guess[] = [];
    const [a, b] = [this.pointFor(s, from, guesses), this.pointFor(s, to, guesses)];
    if (a === b) return;
    const line = addCurve(s, { type: "line", a, b });
    const [level, upright] = tilt(from.at, to.at);
    if (level < STRAIGHTEN.line) guesses.push({ type: "horizontal", of: [line] });
    if (upright < STRAIGHTEN.line) guesses.push({ type: "vertical", of: [line] });
    // The next line goes on from here, unless this one closed the outline.
    if (this.commit(s, guesses) && to.point === undefined) this.placed = [{ at: at(this.sketch, b), point: b }];
  }

  private addRectangle(s: Sketch, from: Spot, to: Spot): void {
    const [[x, y], [u, v]] = [from.at, to.at];
    if (Math.abs(x - u) < 1e-6 || Math.abs(y - v) < 1e-6) { this.problem = "A rectangle needs two opposite corners"; return; }
    const guesses: Guess[] = [];
    const corners = [this.pointFor(s, from, guesses), addPoint(s, [u, y]), this.pointFor(s, to, guesses), addPoint(s, [x, v])];
    corners.forEach((a, i) => {
      const line = addCurve(s, { type: "line", a, b: corners[(i + 1) % 4] });
      guesses.unshift({ type: i % 2 ? "vertical" : "horizontal", of: [line] });
    });
    this.commit(s, guesses);
  }

  private addCircle(s: Sketch, center: Spot, edge: Spot): void {
    const guesses: Guess[] = [];
    const c = this.pointFor(s, center, guesses);
    const circle = addCurve(s, { type: "circle", c, r: this.radiusTo(center, edge) });
    if (edge.point !== undefined) guesses.push({ type: "on", of: [edge.point, circle] });
    this.commit(s, guesses);
  }

  private radiusTo(center: Spot, edge: Spot): number {
    const r = dist(center.at, edge.at);
    const step = niceStep(this.reach);
    return edge.point !== undefined ? r : Math.max(Math.round(Math.round(r / step) * step * 1e6) / 1e6, step);
  }

  private addArc(s: Sketch, from: Spot, to: Spot, via: Spot): void {
    const center = circumcenter(from.at, to.at, via.at);
    if (!center) { this.problem = "These three spots lie on a straight line"; return; }
    const guesses: Guess[] = [];
    const [a, b] = [this.pointFor(s, from, guesses), this.pointFor(s, to, guesses)];
    const ccw = cross(sub(to.at, from.at), sub(via.at, from.at)) < 0;
    addCurve(s, { type: "arc", c: addPoint(s, center), a: ccw ? a : b, b: ccw ? b : a });
    this.commit(s, guesses);
  }

  private addStroke(stroke: Vec2[]): void {
    const shape = recognize(stroke, this.reach);
    if (!shape) { this.problem = "Press and draw. That was too short"; return; }
    const s = structuredClone(this.sketch);
    const guesses: Guess[] = [];
    if (shape.type === "circle") {
      const spot = this.spot(shape.center);
      this.addCircle(s, spot, { at: [spot.at[0] + shape.r, spot.at[1]] });
      return;
    }
    const { closed, sides, smooth } = shape;
    const spots = shape.corners.map((corner, i): Spot => {
      // Only the ends of an open stroke bind to what they touch. Corners may meet points.
      const spot = this.spot(corner);
      return spot.point !== undefined || (!closed && (i === 0 || i === shape.corners.length - 1)) ? spot : { at: corner };
    });
    // Two corners cannot share a point.
    spots.forEach((spot, i) => {
      if (spot.point !== undefined && spots.findIndex((o) => o.point === spot.point) !== i) spots[i] = { at: shape.corners[i] };
    });
    const next = (i: number) => (i + 1) % spots.length;
    const straight = sides.map((side, i) => {
      if (side.type !== "line") return null;
      const [level, upright] = tilt(spots[i].at, spots[next(i)].at);
      return level < STRAIGHTEN.pen ? 1 : upright < STRAIGHTEN.pen ? 0 : null;
    });
    this.evenOut(spots, straight, next);

    const ends = spots.map((spot) => this.pointFor(s, spot, guesses));
    const curves = sides.map((side, i) => {
      const [a, b] = [ends[i], ends[next(i)]];
      if (side.type === "line") return addCurve(s, { type: "line", a, b });
      const [p, q] = [spots[i].at, spots[next(i)].at];
      const c = addPoint(s, recenter(p, q, side.center));
      return addCurve(s, { type: "arc", c, a: side.ccw ? a : b, b: side.ccw ? b : a });
    });
    straight.forEach((axis, i) => {
      if (axis !== null) guesses.push({ type: axis ? "horizontal" : "vertical", of: [curves[i]] });
    });
    spots.forEach((spot, i) => {
      const before = closed ? (i + sides.length - 1) % sides.length : i - 1;
      if (before < 0 || i >= sides.length) return;
      if (smooth[i]) { guesses.push({ type: "tangent", of: [curves[before], curves[i]] }); return; }
      if (sides[before].type !== "line" || sides[i].type !== "line" || (straight[before] !== null && straight[i] !== null)) return;
      const [u, v] = [sub(spot.at, spots[before].at), sub(spots[next(i)].at, spot.at)];
      const lean = Math.abs(Math.atan2(cross(u, v), u[0] * v[0] + u[1] * v[1]));
      if (Math.abs(lean - Math.PI / 2) < STRAIGHTEN.pen) guesses.push({ type: "perpendicular", of: [curves[before], curves[i]] });
    });
    this.commit(s, guesses);
  }

  /** Gives the ends of level and upright sides the same, round coordinate. */
  private evenOut(spots: Spot[], straight: (number | null)[], next: (i: number) => number): void {
    const step = niceStep(this.reach);
    for (const axis of [0, 1]) {
      const group = spots.map((_, i) => i);
      const find = (i: number): number => (group[i] === i ? i : find(group[i]));
      straight.forEach((same, i) => { if (same === axis) group[find(i)] = find(next(i)); });
      const groups = new Map<number, Spot[]>();
      spots.forEach((spot, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), spot]));
      for (const members of groups.values()) {
        const bound = members.find((m) => m.point !== undefined);
        const mean = members.reduce((sum, m) => sum + m.at[axis], 0) / members.length;
        const value = bound ? bound.at[axis] : Math.round(Math.round(mean / step) * step * 1e6) / 1e6;
        for (const m of members) {
          if (m.point === undefined && m.curve === undefined) m.at = axis ? [m.at[0], value] : [value, m.at[1]];
        }
      }
    }
  }

  // ---------- storing ----------

  /** Stores what was drawn, with those of the guessed rules that fit. */
  private commit(s: Sketch, guesses: Guess[] = []): boolean {
    const scope = this.host.scope();
    try {
      let solved = this.solver.solve(s, scope);
      for (const { type, of } of guesses) {
        const trial = structuredClone(solved.sketch);
        addRule(trial, type, of);
        try {
          const next = this.solver.solve(trial, scope);
          if (next.redundant.length <= solved.redundant.length) solved = next;
        } catch { /* it was only a guess */ }
      }
      this.host.store(solved.sketch);
      return true;
    } catch (error) {
      this.problem = (error as Error).message;
      return false;
    }
  }

  /** Stores a change that the user asked for, or says why it cannot be. */
  private apply(s: Sketch, more: { known?: boolean } = {}): boolean {
    try {
      const before = this.solver.solve(this.sketch, this.host.scope()).redundant.length;
      const { sketch, redundant } = this.solver.solve(s, this.host.scope());
      if (!more.known && redundant.length > before) {
        this.problem = "The sketch already makes sure of that";
        return false;
      }
      this.host.store(sketch);
      return true;
    } catch (error) {
      this.problem = (error as Error).message;
      return false;
    }
  }

  // ---------- commands ----------

  private chosen(): { points: number[]; lines: Line[]; rounds: (Arc | Circle)[]; curves: SketchCurve[]; rules: SketchRule[] } {
    const s = this.sketch;
    const ids = [...this.selection];
    const curves = ids.map((id) => (id === ORIGIN ? undefined : curveOf(s, id))).filter((c) => c !== undefined);
    return {
      points: ids.filter((id) => isPoint(s, id)),
      curves,
      lines: curves.filter((c): c is Line => c.type === "line"),
      rounds: curves.filter(isRound),
      rules: s.rules.filter((r) => this.selection.has(r.id)),
    };
  }

  /** The dimension that is selected alone, whose value can be typed. */
  get dimension(): SketchRule | undefined {
    if (this.selection.size !== 1) return undefined;
    const [id] = this.selection;
    return this.sketch.rules.find((r) => r.id === id && isDimension(r));
  }

  constrain(command: ConstraintCommand): void {
    this.stop();
    if (this.tool !== "select") this.tool = "select";
    const s = structuredClone(this.sketch);
    const { points, lines, rounds, curves } = this.chosen();
    const ask = (what: string) => { this.problem = `Select ${what} first`; this.host.changed(); };
    const own = lines.filter((l) => l.id > 0);
    let dimension: SketchRule | null = null;
    switch (command) {
      case "horizontal": case "vertical":
        if (own.length && !points.length) for (const l of own) addRule(s, command, [l.id]);
        else if (points.length === 2 && !curves.length) addRule(s, command, points);
        else return ask("lines or two points");
        break;
      case "parallel": case "perpendicular":
        if (lines.length < 2 || curves.length !== lines.length || points.length) return ask("two lines");
        for (const l of lines.slice(1)) addRule(s, command, [lines[0].id, l.id]);
        break;
      case "equal": {
        const same = own.length >= 2 && !rounds.length ? own : rounds.length >= 2 && !lines.length ? rounds : null;
        if (!same || points.length) return ask("two lines or two circles");
        for (const c of same.slice(1)) addRule(s, "equal", [same[0].id, c.id]);
        break;
      }
      case "tangent":
        if (curves.length !== 2 || !rounds.length || points.length) return ask("an arc or circle and what it touches");
        addRule(s, "tangent", curves.map((c) => c.id));
        break;
      case "join":
        if (points.length === 2 && !curves.length) mergePoints(s, points[0], points[1]);
        else if (points.length && curves.length === 1) for (const p of points) addRule(s, "on", [p, curves[0].id]);
        else return ask("two points, or a point and a line");
        break;
      case "fix": {
        const own = points.filter((p) => p !== ORIGIN);
        if (!own.length || curves.length) return ask("points");
        const fixed = s.rules.filter((r) => r.type === "fixed" && own.includes(r.of[0]));
        if (fixed.length) removeItems(s, new Set(fixed.map((r) => r.id)));
        else for (const p of own) addRule(s, "fixed", [p]);
        break;
      }
      case "dimension":
        dimension = this.measure(s, points, lines, rounds);
        if (!dimension) return ask("a line, a circle, two points or two lines");
        break;
    }
    if (this.apply(s, { known: command === "join" || command === "fix" })) this.selection = new Set(dimension ? [dimension.id] : []);
    this.host.changed();
  }

  /** Adds the dimension that suits the selection, at its present size. */
  private measure(s: Sketch, points: number[], lines: Line[], rounds: (Arc | Circle)[]): SketchRule | null {
    const add = (type: SketchRuleType, of: number[], size: number) => addRule(s, type, of, Math.round(size * 100) / 100);
    const [p, l, r] = [points.length, lines.length, rounds.length];
    if (r === 1 && !p && !l) {
      const [c] = rounds;
      return c.type === "circle" ? add("diameter", [c.id], c.r * 2) : add("radius", [c.id], radiusOf(s, c));
    }
    if (r) return null;
    if (p === 2 && !l) return add("length", points, dist(at(s, points[0]), at(s, points[1])));
    if (p === 1 && l === 1) return add("distance", [points[0], lines[0].id], this.gap(s, points[0], lines[0]));
    if (l === 1 && !p && lines[0].id > 0) return add("length", [lines[0].id], dist(at(s, lines[0].a), at(s, lines[0].b)));
    if (l !== 2 || p) return null;
    const [a, b] = lines;
    const ends = angleEnds(s, [a.id, b.id])!.map((id) => at(s, id));
    const [u, v] = [sub(ends[1], ends[0]), sub(ends[3], ends[2])];
    const angle = Math.atan2(cross(u, v), u[0] * v[0] + u[1] * v[1]);
    if (Math.min(Math.abs(angle), Math.PI - Math.abs(angle)) < 0.02) {
      const [from, to] = a.id > 0 ? [a, b] : [b, a];
      return add("distance", [from.a, to.id], this.gap(s, from.a, to));
    }
    return add("angle", angle > 0 ? [a.id, b.id] : [b.id, a.id], (Math.abs(angle) * 180) / Math.PI);
  }

  private gap(s: Sketch, point: number, line: Line): number {
    const [a, along] = [at(s, line.a), sub(at(s, line.b), at(s, line.a))];
    return Math.abs(cross(along, sub(at(s, point), a))) / Math.hypot(...along);
  }

  toggleConstruction(): void {
    const { curves } = this.chosen();
    const own = curves.filter((c) => c.id > 0);
    if (!own.length) { this.problem = "Select lines first"; this.host.changed(); return; }
    const s = structuredClone(this.sketch);
    const on = own.some((c) => !c.construction);
    for (const c of s.curves) if (own.some((o) => o.id === c.id)) c.construction = on || undefined;
    this.host.store(s);
  }

  deleteSelected(): void {
    const s = structuredClone(this.sketch);
    removeItems(s, this.selection);
    this.selection.clear();
    this.stop();
    try {
      this.host.store(this.solver.solve(s, this.host.scope()).sketch);
    } catch {
      // Deleting must also work while the rules contradict each other.
      this.host.store(s);
    }
  }

  // ---------- showing ----------

  /** How far the sketch reaches from its origin. */
  extent(): number {
    const s = this.dragged ?? this.sketch;
    return s.curves.reduce((far, c) => Math.max(far, ...outline(s, c).map(([x, y]) => Math.max(Math.abs(x), Math.abs(y)))), 0);
  }

  private ruleLabels(s: Sketch): { id: number; x: number; y: number; text: string; dimension: boolean }[] {
    const crowd = new Map<number, number>();
    const gap = this.reach * 1.6;
    const scope = this.host.scope();
    return s.rules.map((rule) => {
      const last = rule.of[rule.of.length - 1];
      const where = (id: number): Vec2 => {
        const curve = isPoint(s, id) ? undefined : curveOf(s, id);
        return curve ? middleOf(s, curve) : at(s, id);
      };
      const dimension = isDimension(rule);
      const spread = rule.type === "distance" || (rule.type === "length" && rule.of.length === 2) || rule.type === "angle";
      let [x, y] = spread ? middle(where(rule.of[0]), rule.type === "distance" ? this.foot(s, rule) : where(last)) : where(last);
      // Labels at the same place line up beside each other.
      const key = spread ? rule.id : last;
      const place = crowd.get(key) ?? 0;
      crowd.set(key, place + 1);
      const own = isPoint(s, last) ? undefined : curveOf(s, last);
      const upright = own?.type === "line" && tilt(at(s, own.a), at(s, own.b))[1] < Math.PI / 4;
      if (upright) { x += gap; y += place * gap * 1.4; } else { x += place * gap * 1.4; y += gap; }
      return { id: rule.id, x, y, text: dimension ? dimensionText(rule, scope) : RULE_MARKS[rule.type]!, dimension };
    });
  }

  private foot(s: Sketch, rule: SketchRule): Vec2 {
    const p = at(s, rule.of[0]);
    const line = curveOf(s, rule.of[1]) as Line;
    const [a, along] = [at(s, line.a), sub(at(s, line.b), at(s, line.a))];
    const t = (sub(p, a)[0] * along[0] + sub(p, a)[1] * along[1]) / (along[0] ** 2 + along[1] ** 2);
    return [a[0] + along[0] * t, a[1] + along[1] * t];
  }

  view(): SketchView {
    const s = this.dragged ?? this.sketch;
    const span = Math.max(this.extent() * 1.3, this.reach * 25);
    const paint = (id: number, color: string) => (this.selection.has(id) ? COLORS.selected : this.hover === id ? COLORS.hover : color);
    const strong = (id: number) => (this.selection.has(id) || this.hover === id ? 3 : 2);
    const curves: SketchView["curves"] = [
      { points: [-span, 0, span, 0], color: paint(X_AXIS, COLORS.xAxis), width: strong(X_AXIS) - 1 },
      { points: [0, -span, 0, span], color: paint(Y_AXIS, COLORS.yAxis), width: strong(Y_AXIS) - 1 },
    ].map((c) => ({ ...c, points: c.points.map((v) => Math.round(v * 1e3) / 1e3) }));
    const color = this.freedom ? COLORS.free : COLORS.settled;
    for (const c of s.curves) {
      curves.push({
        points: flat(outline(s, c)), color: paint(c.id, c.construction ? COLORS.construction : color),
        width: strong(c.id) - (c.construction ? 1 : 0),
      });
    }
    for (const points of this.preview()) curves.push({ points: flat(points), color: COLORS.hover, width: 2 });

    const loose = new Set(looseEnds(s));
    const dot = ([x, y]: Vec2, tint: string) => ({ x: Math.round(x * 1e3) / 1e3, y: Math.round(y * 1e3) / 1e3, color: tint });
    const dots = [dot([0, 0], paint(ORIGIN, COLORS.rule)), ...s.points.map((p) => dot([p.x, p.y], paint(p.id, loose.has(p.id) ? COLORS.loose : color)))];
    for (const spot of this.placed) dots.push(dot(spot.at, COLORS.hover));
    if (this.cursor && this.tool !== "select" && !this.stroke) dots.push(dot(this.cursor.at, COLORS.hover));

    const labels = this.ruleLabels(s).map(({ id, x, y, text, dimension }) => ({
      x: Math.round(x * 1e3) / 1e3, y: Math.round(y * 1e3) / 1e3, text, color: paint(id, dimension ? COLORS.dimension : COLORS.rule),
    }));
    const size = this.previewSize();
    if (size && this.cursor) {
      labels.push({ x: this.cursor.at[0] + this.reach * 2, y: this.cursor.at[1] + this.reach * 2, text: size, color: COLORS.hover });
    }
    return { curves, dots, labels };
  }

  /** What the next click would make. */
  private preview(): Vec2[][] {
    if (this.stroke) return [this.stroke];
    const { placed: [a, b], cursor, tool } = this;
    if (!a || !cursor) return [];
    const to = cursor.at;
    if (tool === "rect") return [[a.at, [to[0], a.at[1]], to, [a.at[0], to[1]], a.at]];
    if (tool === "circle") {
      const r = this.radiusTo(a, cursor);
      return [Array.from({ length: 49 }, (_, i) => onCircle(a.at, r, (i * Math.PI) / 24))];
    }
    if (tool === "arc" && b) {
      const center = circumcenter(a.at, b.at, to);
      if (!center) return [[a.at, b.at]];
      const ccw = cross(sub(b.at, a.at), sub(to, a.at)) < 0;
      const s = emptySketch();
      const [c, p, q] = [center, ccw ? a.at : b.at, ccw ? b.at : a.at].map((v) => addPoint(s, v));
      addCurve(s, { type: "arc", c, a: p, b: q });
      return [outline(s, s.curves[0])];
    }
    return [[a.at, to]];
  }

  private previewSize(): string | null {
    const { placed: [a, b], cursor, tool } = this;
    if (!a || !cursor || b) return null;
    const size = (v: number) => String(+Math.abs(v).toFixed(2));
    if (tool === "rect") return `${size(cursor.at[0] - a.at[0])} × ${size(cursor.at[1] - a.at[1])}`;
    if (tool === "circle") return `Ø ${size(this.radiusTo(a, cursor) * 2)}`;
    return size(dist(a.at, cursor.at));
  }
}

function dimensionText(rule: SketchRule, scope: Scope): string {
  let text = String(rule.value);
  try {
    text = String(+evaluate(rule.value!, scope).toFixed(3));
  } catch { /* shows the formula that does not work */ }
  const sign = rule.type === "diameter" ? "Ø" : rule.type === "radius" ? "R" : "";
  return `${sign}${text}${rule.type === "angle" ? "°" : ""}${typeof rule.value === "string" ? " fx" : ""}`;
}

function circumcenter(a: Vec2, b: Vec2, c: Vec2): Vec2 | null {
  const [u, v] = [sub(b, a), sub(c, a)];
  const d = 2 * cross(u, v);
  const [uu, vv] = [u[0] ** 2 + u[1] ** 2, v[0] ** 2 + v[1] ** 2];
  if (Math.abs(d) < 1e-6 * Math.max(uu, vv)) return null;
  return [a[0] + (v[1] * uu - u[1] * vv) / d, a[1] + (u[0] * vv - v[0] * uu) / d];
}

/** Moves an arc's centre so that it is as far from both ends, after those moved a little. */
function recenter(a: Vec2, b: Vec2, center: Vec2): Vec2 {
  const m = middle(a, b);
  const along = sub(b, a);
  const size = along[0] ** 2 + along[1] ** 2;
  if (!size) return center;
  const t = (sub(center, m)[0] * along[0] + sub(center, m)[1] * along[1]) / size;
  return [center[0] - along[0] * t, center[1] - along[1] * t];
}
