import { describe, expect, it } from "vitest";
import type { Vec2 } from "../src/sketch/geometry";
import { recognize, type Shape } from "../src/sketch/recognize";

/** A repeatable hand: wobbles slowly by a share of the size and shakes a little. */
function hand(path: (t: number) => Vec2, seed: number, size: number, samples = 140): Vec2[] {
  let state = seed * 7919 + 1;
  const random = () => { state = (state * 48271) % 2147483647; return state / 2147483647 - 0.5; };
  const waves = Array.from({ length: 4 }, (_, i) => [random() * 6.28, random() * 6.28, 2 + i * 2.3]);
  return Array.from({ length: samples + 1 }, (_, i) => {
    const t = i / samples;
    const [x, y] = path(t);
    const wobble = (k: number) => waves.reduce((s, w) => s + Math.sin(t * w[2] * 6.28 + w[k]), 0) * size * 0.0035 + random() * size * 0.004;
    return [x + wobble(0), y + wobble(1)];
  });
}

const through = (corners: Vec2[]) => (t: number): Vec2 => {
  const lengths = corners.slice(1).map((c, i) => Math.hypot(c[0] - corners[i][0], c[1] - corners[i][1]));
  let left = t * lengths.reduce((a, b) => a + b, 0);
  let i = 0;
  while (i < lengths.length - 1 && left > lengths[i]) left -= lengths[i++];
  const [a, b, k] = [corners[i], corners[i + 1], left / lengths[i]];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
};

const kinds = (s: Shape | null) => (s?.type === "path" ? `${s.closed ? "closed" : "open"} ${s.sides.map((x) => x.type).join(" ")}` : s?.type);
const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
const each = (path: (t: number) => Vec2, size: number) => seeds.map((seed) => recognize(hand(path, seed, size), size * 0.02));

describe("freehand strokes", () => {
  it("sees a line", () => {
    for (const s of each(through([[0, 0], [40, 8]]), 41)) expect(kinds(s)).toBe("open line");
  });

  it("sees a rectangle, also when it overshoots or does not quite close", () => {
    for (const end of [[0, 0], [0, -4], [1, 3]] as Vec2[]) {
      for (const s of each(through([[0, 0], [40, 0], [40, 25], [0, 25], end]), 47)) {
        expect(kinds(s)).toBe("closed line line line line");
        for (const corner of [[0, 0], [40, 0], [40, 25], [0, 25]]) {
          expect(Math.min(...(s as { corners: Vec2[] }).corners.map((c) => Math.hypot(c[0] - corner[0], c[1] - corner[1])))).toBeLessThan(3);
        }
      }
    }
  });

  it("sees a circle, also a flat one", () => {
    const circle = (squash: number) => (t: number): Vec2 => [20 * Math.cos(6.4 * t), 20 * squash * Math.sin(6.4 * t)];
    for (const s of [...each(circle(1), 56), ...each(circle(0.88), 56)]) {
      expect(kinds(s)).toBe("circle");
      expect((s as { r: number }).r).toBeGreaterThan(17);
    }
  });

  it("sees other shapes with corners", () => {
    for (const s of each(through([[0, 0], [40, 0], [20, 30], [0, 0]]), 45)) expect(kinds(s)).toBe("closed line line line");
    for (const s of each(through([[0, 0], [40, 0], [40, 10], [12, 10], [12, 40], [0, 40], [0, 0]]), 56)) {
      expect(kinds(s)).toBe(`closed${" line".repeat(6)}`);
    }
    for (const s of each(through([[0, 0], [20, 15], [40, 0]]), 43)) expect(kinds(s)).toBe("open line line");
  });

  it("sees an arc and a slot with smooth ends", () => {
    for (const s of each((t) => [30 * Math.cos(2 * t), 30 * Math.sin(2 * t)], 50)) expect(kinds(s)).toBe("open arc");
    const slot = (t: number): Vec2 => {
      const u = t * (80 + 20 * Math.PI);
      if (u < 40) return [u, -10];
      if (u < 40 + 10 * Math.PI) return [40 + 10 * Math.sin((u - 40) / 10), -10 * Math.cos((u - 40) / 10)];
      if (u < 80 + 10 * Math.PI) return [80 + 10 * Math.PI - u, 10];
      const v = (u - 80 - 10 * Math.PI) / 10;
      return [-10 * Math.sin(v), 10 * Math.cos(v)];
    };
    for (const s of each(slot, 63)) {
      expect(kinds(s)!.split(" ").slice(1).sort().join(" ")).toBe("arc arc line line");
      expect((s as { smooth: boolean[] }).smooth.filter(Boolean).length).toBeGreaterThanOrEqual(3);
    }
  });

  it("sees corners between lines and arcs", () => {
    // A door: three straight sides and a round top.
    const door = (t: number): Vec2 => (t < 0.65 ? through([[-15, 30], [-15, 0], [15, 0], [15, 30]])(t / 0.65)
      : [15 * Math.cos(((t - 0.65) / 0.35) * Math.PI), 30 + 15 * Math.sin(((t - 0.65) / 0.35) * Math.PI)]);
    for (const s of each(door, 54)) expect(kinds(s)!.split(" ").sort().join(" ")).toBe("arc closed line line line");
  });

  it("ignores a tap", () => {
    expect(recognize([[0, 0], [0.1, 0]], 1)).toBeNull();
    expect(recognize([[0, 0]], 1)).toBeNull();
  });
});
