// Reading and editing a sketch, without solving it.
import type { Sketch, SketchCurve, SketchPoint, SketchRule, SketchRuleType } from "../model/types";

export type Vec2 = [number, number];
export type Line = Extract<SketchCurve, { type: "line" }>;
export type Arc = Extract<SketchCurve, { type: "arc" }>;
export type Circle = Extract<SketchCurve, { type: "circle" }>;

export const ORIGIN = 0;
export const X_AXIS = -1;
export const Y_AXIS = -2;

export const DIMENSIONS = {
  length: "Length", distance: "Distance", radius: "Radius", diameter: "Diameter", angle: "Angle",
} as const satisfies Partial<Record<SketchRuleType, string>>;

export const isDimension = (rule: SketchRule) => rule.type in DIMENSIONS;

export const emptySketch = (): Sketch => ({ nextId: 1, points: [], curves: [], rules: [] });

export const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
export const dist = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const cross = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0];
export const middle = (a: Vec2, b: Vec2): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

const AXES: Line[] = [
  { id: X_AXIS, type: "line", a: ORIGIN, b: X_AXIS, construction: true },
  { id: Y_AXIS, type: "line", a: ORIGIN, b: Y_AXIS, construction: true },
];

export function at(s: Sketch, point: number): Vec2 {
  if (point === ORIGIN) return [0, 0];
  if (point === X_AXIS) return [1, 0];
  if (point === Y_AXIS) return [0, 1];
  const p = s.points.find((q) => q.id === point);
  if (!p) throw new Error(`The sketch has no point ${point}`);
  return [p.x, p.y];
}

export const curveOf = (s: Sketch, id: number): SketchCurve | undefined =>
  id < 0 ? AXES.find((c) => c.id === id) : s.curves.find((c) => c.id === id);

export const isPoint = (s: Sketch, id: number) => id === ORIGIN || s.points.some((p) => p.id === id);

/** The points that a curve is made of. */
export const pointsOf = (c: SketchCurve): number[] =>
  c.type === "line" ? [c.a, c.b] : c.type === "arc" ? [c.c, c.a, c.b] : [c.c];

/** The ends that another curve can continue from. */
export const endsOf = (c: SketchCurve): number[] => (c.type === "circle" ? [] : [c.a, c.b]);

export const sharedEnd = (a: SketchCurve, b: SketchCurve) => endsOf(a).find((p) => endsOf(b).includes(p));

export const radiusOf = (s: Sketch, c: Arc | Circle) => (c.type === "circle" ? c.r : dist(at(s, c.c), at(s, c.a)));

/** Start angle and how far an arc turns, in radians. */
export function sweepOf(s: Sketch, arc: Arc): { start: number; sweep: number } {
  const angle = (p: number) => { const [x, y] = sub(at(s, p), at(s, arc.c)); return Math.atan2(y, x); };
  const start = angle(arc.a);
  let sweep = angle(arc.b) - start;
  while (sweep <= 1e-9) sweep += 2 * Math.PI;
  return { start, sweep };
}

export function onCircle(center: Vec2, r: number, angle: number): Vec2 {
  return [center[0] + r * Math.cos(angle), center[1] + r * Math.sin(angle)];
}

/** The curve as a chain of points, from a to b. */
export function outline(s: Sketch, c: SketchCurve): Vec2[] {
  if (c.type === "line") return [at(s, c.a), at(s, c.b)];
  const center = at(s, c.c);
  const r = radiusOf(s, c);
  const { start, sweep } = c.type === "arc" ? sweepOf(s, c) : { start: 0, sweep: 2 * Math.PI };
  const steps = Math.max(4, Math.ceil(sweep / (Math.PI / 32)));
  return Array.from({ length: steps + 1 }, (_, i) => onCircle(center, r, start + (sweep * i) / steps));
}

/** A point in the middle of a curve, to hang a label on. */
export function middleOf(s: Sketch, c: SketchCurve): Vec2 {
  if (c.type === "line") return middle(at(s, c.a), at(s, c.b));
  if (c.type === "circle") return onCircle(at(s, c.c), c.r, Math.PI / 4);
  const { start, sweep } = sweepOf(s, c);
  return onCircle(at(s, c.c), radiusOf(s, c), start + sweep / 2);
}

export function nearestOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const along = sub(b, a);
  const size = along[0] ** 2 + along[1] ** 2;
  const t = size ? Math.min(1, Math.max(0, (sub(p, a)[0] * along[0] + sub(p, a)[1] * along[1]) / size)) : 0;
  return [a[0] + along[0] * t, a[1] + along[1] * t];
}

/** The spot on a curve that is closest to p. */
export function nearestOn(s: Sketch, c: SketchCurve, p: Vec2): Vec2 {
  if (c.id === X_AXIS) return [p[0], 0];
  if (c.id === Y_AXIS) return [0, p[1]];
  if (c.type === "line") return nearestOnSegment(p, at(s, c.a), at(s, c.b));
  const center = at(s, c.c);
  const [x, y] = sub(p, center);
  const angle = Math.atan2(y, x);
  if (c.type === "arc") {
    const { start, sweep } = sweepOf(s, c);
    const turn = ((angle - start) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    if (turn > sweep) {
      const [a, b] = [at(s, c.a), at(s, c.b)];
      return dist(p, a) < dist(p, b) ? a : b;
    }
  }
  return onCircle(center, radiusOf(s, c), angle);
}

/** The four ends of two lines whose angle is measured, each from where they meet. */
export function angleEnds(s: Sketch, [first, second]: number[]): [number, number, number, number] | null {
  const [a, b] = [curveOf(s, first), curveOf(s, second)];
  if (a?.type !== "line" || b?.type !== "line") return null;
  const shared = sharedEnd(a, b);
  if (shared === undefined) return [a.a, a.b, b.a, b.b];
  return [shared, a.a === shared ? a.b : a.a, shared, b.a === shared ? b.b : b.a];
}

// ---------- editing ----------

export function addPoint(s: Sketch, [x, y]: Vec2): number {
  const id = s.nextId++;
  s.points.push({ id, x, y });
  return id;
}

type NewCurve = SketchCurve extends infer C ? (C extends SketchCurve ? Omit<C, "id"> : never) : never;

export function addCurve(s: Sketch, curve: NewCurve): number {
  const id = s.nextId++;
  s.curves.push({ id, ...curve } as SketchCurve);
  return id;
}

export function addRule(s: Sketch, type: SketchRuleType, of: number[], value?: number): SketchRule {
  const rule: SketchRule = { id: s.nextId++, type, of, ...(value === undefined ? {} : { value }) };
  s.rules.push(rule);
  return rule;
}

/** Drops rules about things that are gone and points that nothing uses. */
export function tidy(s: Sketch): void {
  const used = new Set(s.curves.flatMap(pointsOf));
  s.points = s.points.filter((p) => used.has(p.id));
  s.rules = s.rules.filter((r) => r.of.every((id) => isPoint(s, id) || curveOf(s, id)) && new Set(r.of).size === r.of.length);
}

export function removeItems(s: Sketch, ids: Set<number>): void {
  s.rules = s.rules.filter((r) => !ids.has(r.id));
  s.curves = s.curves.filter((c) => !ids.has(c.id) && !pointsOf(c).some((p) => ids.has(p)));
  tidy(s);
}

/** Makes one point of two. The origin always stays. */
export function mergePoints(s: Sketch, a: number, b: number): void {
  const [keep, drop] = b === ORIGIN ? [b, a] : [a, b];
  const swap = (id: number) => (id === drop ? keep : id);
  for (const c of s.curves) {
    if (c.type !== "circle") { c.a = swap(c.a); c.b = swap(c.b); }
    if (c.type !== "line") c.c = swap(c.c);
  }
  for (const r of s.rules) r.of = r.of.map(swap);
  s.curves = s.curves.filter((c) => c.type === "circle" || c.a !== c.b);
  tidy(s);
}

export const pointById = (s: Sketch, id: number): SketchPoint | undefined => s.points.find((p) => p.id === id);
