// Turns a freehand stroke into clean lines, arcs and circles.
import { cross, dist, middle, nearestOnSegment, sub, type Vec2 } from "./geometry";

export type Side = { type: "line" } | { type: "arc"; center: Vec2; ccw: boolean };

export type Shape =
  | { type: "circle"; center: Vec2; r: number }
  | {
    type: "path";
    closed: boolean;
    /** Side n goes from corner n to the next one, in a closed path back to the first. */
    corners: Vec2[];
    sides: Side[];
    /** Whether the sides before and after a corner run into each other without a kink. */
    smooth: boolean[];
  };

const SAMPLES = 64;
/** How far a hand strays from what it means to draw, as a share of the drawing's size. */
const SHAKE = 0.02;
/** What one more side costs, in squared shakes. Higher gives fewer, longer sides. */
const LINE_COST = 20;
const ARC_COST = 40;
const CIRCLE_SHAKE = 0.075;
const SMOOTH = (25 * Math.PI) / 180;

/** The angle from one direction to another, counter-clockwise. */
const turn = (a: Vec2, b: Vec2) => Math.atan2(cross(a, b), a[0] * b[0] + a[1] * b[1]);

const total = (points: Vec2[]) => points.reduce((sum, p, i) => (i ? sum + dist(p, points[i - 1]) : 0), 0);

/** The same path with evenly spaced points. */
function resample(points: Vec2[], count: number): Vec2[] {
  const step = total(points) / (count - 1);
  const out: Vec2[] = [points[0]];
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const size = dist(a, b);
    while (out.length < count - 1 && step * out.length <= walked + size) {
      const t = (step * out.length - walked) / size;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    walked += size;
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Cuts off what overlaps when a stroke comes back to its beginning. */
function closeUp(points: Vec2[], gap: number): Vec2[] | null {
  const part = Math.ceil(points.length * 0.15);
  let best = { gap, i: -1, j: -1 };
  for (let i = 0; i < part; i++) {
    for (let j = points.length - part; j < points.length; j++) {
      // Prefer to keep more of the stroke where it makes little difference.
      const d = dist(points[i], points[j]) + (i + points.length - 1 - j) * gap * 0.02;
      if (d < best.gap) best = { gap: d, i, j };
    }
  }
  return best.i < 0 ? null : points.slice(best.i, best.j + 1);
}

function fitCircle(points: Vec2[]): { center: Vec2; r: number; error: number } {
  const n = points.length;
  const mean: Vec2 = [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
  let [xx, xy, yy, xz, yz] = [0, 0, 0, 0, 0];
  for (const p of points) {
    const [x, y] = sub(p, mean);
    const z = x * x + y * y;
    xx += x * x; xy += x * y; yy += y * y; xz += x * z; yz += y * z;
  }
  const det = 2 * (xx * yy - xy * xy);
  const center: Vec2 = det ? [mean[0] + (xz * yy - yz * xy) / det, mean[1] + (yz * xx - xz * xy) / det] : mean;
  const r = points.reduce((s, p) => s + dist(p, center), 0) / n;
  const error = Math.sqrt(points.reduce((s, p) => s + (dist(p, center) - r) ** 2, 0) / n);
  return { center, r, error };
}

/** The best arc from the first point to the last. */
function fitArc(points: Vec2[]): { side: Side; error: number } | null {
  const [a, b] = [points[0], points[points.length - 1]];
  const m = middle(a, b);
  const half = dist(a, b) / 2;
  if (half < 1e-9) return null;
  const n: Vec2 = [-(b[1] - a[1]) / (2 * half), (b[0] - a[0]) / (2 * half)];
  // The centre is m + t n. Every point gives one equation that is linear in t.
  let [top, bottom] = [0, 0];
  for (const p of points) {
    const [x, y] = sub(p, m);
    const across = 2 * (x * n[0] + y * n[1]);
    top += (x * x + y * y - half * half) * across;
    bottom += across * across;
  }
  if (bottom < 1e-12) return null;
  const t = top / bottom;
  const center: Vec2 = [m[0] + n[0] * t, m[1] + n[1] * t];
  const r = Math.hypot(t, half);
  if (r > half * 3.5) return null; // a side this flat is more likely a crooked line
  let [error, turned] = [0, 0];
  points.forEach((p, i) => {
    error += (dist(p, center) - r) ** 2;
    if (i) turned += turn(sub(points[i - 1], center), sub(p, center));
  });
  if (Math.abs(turned) > 1.8 * Math.PI) return null;
  return { side: { type: "arc", center, ccw: turned > 0 }, error };
}

function straightError(points: Vec2[]): number {
  const [a, b] = [points[0], points[points.length - 1]];
  return points.reduce((sum, p) => sum + dist(p, nearestOnSegment(p, a, b)) ** 2, 0);
}

/** Splits the path into the sides that explain it best for the least cost. */
function split(points: Vec2[], shake: number): { ends: number[]; sides: Side[] } {
  const best = points.map(() => ({ cost: Infinity, from: 0, side: { type: "line" } as Side }));
  best[0].cost = 0;
  for (let j = 2; j < points.length; j++) {
    for (let i = 0; i <= j - 2; i++) {
      if (best[i].cost + LINE_COST >= best[j].cost) continue;
      const piece = points.slice(i, j + 1);
      const straight = straightError(piece);
      const options: [number, number, Side][] = [[LINE_COST, straight, { type: "line" }]];
      const arc = piece.length > 5 ? fitArc(piece) : null;
      if (arc) options.push([ARC_COST, arc.error, arc.side]);
      for (const [price, error, side] of options) {
        const cost = best[i].cost + price + error / shake ** 2;
        if (cost < best[j].cost) best[j] = { cost, from: i, side };
      }
    }
  }
  const ends = [points.length - 1];
  const sides: Side[] = [];
  while (ends[0] > 0) {
    sides.unshift(best[ends[0]].side);
    ends.unshift(best[ends[0]].from);
  }
  return { ends, sides };
}

/** Turns a closed path so that it begins at its sharpest corner. */
function startAtCorner(points: Vec2[]): Vec2[] {
  const ring = points.slice(0, -1);
  const n = ring.length;
  const straw = (i: number) => dist(ring[(i + n - 4) % n], ring[(i + 4) % n]);
  let corner = 0;
  for (let i = 1; i < n; i++) if (straw(i) < straw(corner)) corner = i;
  return [...ring.slice(corner), ...ring.slice(0, corner), ring[corner]];
}

/** The line that lies best along the points: a spot on it and its direction. */
function trend(points: Vec2[]): { spot: Vec2; dir: Vec2 } {
  const n = points.length;
  const spot: Vec2 = [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
  let [xx, xy, yy] = [0, 0, 0];
  for (const p of points) { const [x, y] = sub(p, spot); xx += x * x; xy += x * y; yy += y * y; }
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  return { spot, dir: [Math.cos(angle), Math.sin(angle)] };
}

function direction(corners: Vec2[], sides: Side[], side: number, atEnd: boolean): Vec2 {
  const [a, b] = [corners[side], corners[(side + 1) % corners.length]];
  const s = sides[side];
  if (s.type === "line") return sub(b, a);
  const [x, y] = sub(atEnd ? b : a, s.center);
  return s.ccw ? [-y, x] : [y, -x];
}

/** `reach` is how close counts as the same spot. Null when there is too little to go by. */
export function recognize(stroke: Vec2[], reach: number): Shape | null {
  const raw = stroke.filter((p, i) => !i || dist(p, stroke[i - 1]) > 1e-9);
  const xs = raw.map((p) => p[0]);
  const ys = raw.map((p) => p[1]);
  const size = raw.length ? Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) : 0;
  if (raw.length < 2 || size < reach * 2) return null;

  let points = resample(raw, SAMPLES);
  const loop = closeUp(points, Math.max(reach * 2, size * 0.18));
  const closed = loop !== null;
  if (loop) points = startAtCorner(resample([...loop, loop[0]], SAMPLES));

  const shake = Math.max(size * SHAKE, reach * 0.15);
  let found = split(points, shake);
  if (closed && found.ends.length > 2) {
    // The beginning was a guess and may lie in the middle of a side. Begin at a corner that was found.
    points = [...points.slice(found.ends[1]), ...points.slice(1, found.ends[1] + 1)];
    found = split(points, shake);
  }
  const { ends, sides } = found;
  if (closed) {
    const circle = fitCircle(points);
    if (circle.error < circle.r * CIRCLE_SHAKE || sides.length < 2) return { type: "circle", center: circle.center, r: circle.r };
  }

  const corners = (closed ? ends.slice(0, -1) : ends).map((i) => points[i]);
  // Hands round corners off. Where two straight sides meet, extend them.
  corners.forEach((corner, i) => {
    const before = closed ? (i + sides.length - 1) % sides.length : i - 1;
    if (before < 0 || i >= sides.length || sides[before].type !== "line" || sides[i].type !== "line") return;
    const inner = (side: number) => {
      const list = points.slice(ends[side], ends[side + 1] + 1);
      const trim = Math.floor(list.length * 0.15);
      return trend(list.slice(trim, list.length - trim));
    };
    const [p, q] = [inner(before), inner(i)];
    const slant = cross(p.dir, q.dir);
    if (Math.abs(slant) < 0.2) return;
    const t = cross(sub(q.spot, p.spot), q.dir) / slant;
    const meet: Vec2 = [p.spot[0] + p.dir[0] * t, p.spot[1] + p.dir[1] * t];
    if (dist(meet, corner) < size * 0.12) corners[i] = meet;
  });

  const smooth = corners.map((_, i) => {
    const before = closed ? (i + sides.length - 1) % sides.length : i - 1;
    if (before < 0 || i >= sides.length || (sides[before].type === "line" && sides[i].type === "line")) return false;
    const [u, v] = [direction(corners, sides, before, true), direction(corners, sides, i, false)];
    return Math.abs(turn(u, v)) < SMOOTH;
  });
  return { type: "path", closed, corners, sides, smooth };
}
