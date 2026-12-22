// Finds the closed outlines of a sketch: what gets extruded or revolved.
import type { Sketch, SketchCurve } from "../model/types";
import { at, cross, endsOf, middleOf, outline, sub, type Circle, type Vec2 } from "./geometry";

export type Side = { to: Vec2; via?: Vec2 };
/** A closed outline: a circle, or sides that end where the first began. */
export type Loop = { circle: Circle; center: Vec2 } | { from: Vec2; sides: Side[] };
export interface Area { outer: Loop; holes: Loop[] }

/** Points where only one curve ends, so that the outline has a gap there. */
export function looseEnds(s: Sketch): number[] {
  const count = new Map<number, number>();
  for (const c of s.curves) if (!c.construction) for (const p of endsOf(c)) count.set(p, (count.get(p) ?? 0) + 1);
  return [...count].filter(([, n]) => n === 1).map(([p]) => p);
}

interface Found { loop: Loop; polygon: Vec2[] }

function chains(s: Sketch): Found[] {
  const found: Found[] = [];
  const left = new Set(s.curves.filter((c) => !c.construction));
  const beside = new Map<number, SketchCurve[]>();
  for (const c of left) {
    if (c.type === "circle") {
      left.delete(c);
      found.push({ loop: { circle: c, center: at(s, c.c) }, polygon: outline(s, c).slice(1) });
    }
    for (const p of endsOf(c)) beside.set(p, [...(beside.get(p) ?? []), c]);
  }
  if ([...beside.values()].some((list) => list.length > 2)) {
    throw new Error("More than two lines meet at one point. Turn the extra ones into construction lines.");
  }
  for (const first of left) {
    left.delete(first);
    const begin = endsOf(first)[0];
    const sides: Side[] = [];
    const polygon: Vec2[] = [];
    let curve: SketchCurve | undefined = first;
    let here = begin;
    while (curve) {
      left.delete(curve);
      const points = outline(s, curve);
      const forward = endsOf(curve)[0] === here;
      here = endsOf(curve)[forward ? 1 : 0];
      if (!forward) points.reverse();
      polygon.push(...points.slice(1));
      sides.push({ to: at(s, here), via: curve.type === "arc" ? middleOf(s, curve) : undefined });
      curve = beside.get(here)!.find((c) => left.has(c));
    }
    if (here === begin && sides.length > 1) found.push({ loop: { from: at(s, begin), sides }, polygon });
  }
  return found;
}

const inside = ([x, y]: Vec2, polygon: Vec2[]) => {
  let odd = false;
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  });
  return odd;
};

function cut(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const side = (p: Vec2, q: Vec2, r: Vec2) => {
    const area = cross(sub(q, p), sub(r, p));
    const slack = 1e-7 * Math.hypot(...sub(q, p)) * Math.max(Math.hypot(...sub(r, p)), 1e-3);
    return Math.abs(area) < slack ? 0 : Math.sign(area);
  };
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

function anyCross(polygons: Vec2[][]): boolean {
  const pieces = polygons.flatMap((polygon) => polygon.map((a, i): [Vec2, Vec2] => [a, polygon[(i + 1) % polygon.length]]));
  // From left to right, so that only pieces side by side are compared.
  const left = ([a, b]: [Vec2, Vec2]) => Math.min(a[0], b[0]);
  pieces.sort((p, q) => left(p) - left(q));
  return pieces.some((p, i) => {
    const right = Math.max(p[0][0], p[1][0]);
    for (let j = i + 1; j < pieces.length && left(pieces[j]) <= right; j++) if (cut(...p, ...pieces[j])) return true;
    return false;
  });
}

/** The areas the sketch encloses. Outlines within others are holes, and within those, islands. */
export function areasOf(s: Sketch): Area[] {
  const found = chains(s);
  if (!found.length) {
    throw new Error(s.curves.length ? "The sketch has no closed outline. Join the loose ends." : "The sketch is empty");
  }
  if (anyCross(found.map((f) => f.polygon))) throw new Error("Lines of the sketch cross each other");
  const around = found.map((f) => found.filter((g) => g !== f && inside(f.polygon[0], g.polygon)));
  return found.flatMap((f, i) => {
    if (around[i].length % 2) return [];
    const holes = found.filter((g, j) => around[j].length === around[i].length + 1 && around[j].includes(f));
    return [{ outer: f.loop, holes: holes.map((h) => h.loop) }];
  });
}
