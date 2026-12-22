import { beforeAll, describe, expect, it } from "vitest";
import { measureVolume } from "replicad";
import { buildDocument, setSolver } from "../src/kernel/build";
import { emptyDocument, renameParameter } from "../src/model/document";
import type { ExtrudeFeature, Sketch } from "../src/model/types";
import {
  addCurve, addPoint, addRule, at, curveOf, dist, emptySketch, mergePoints, ORIGIN, radiusOf, removeItems, X_AXIS, type Vec2,
} from "../src/sketch/geometry";
import { areasOf, looseEnds } from "../src/sketch/profile";
import { SketchError, SketchSolver } from "../src/sketch/solve";
import { initOC } from "./oc";

let solver: SketchSolver;
beforeAll(async () => {
  await initOC();
  solver = await SketchSolver.load();
  setSolver(solver);
}, 60_000);

/** A closed outline through the given corners. */
function polygon(s: Sketch, corners: Vec2[]): { points: number[]; lines: number[] } {
  const points = corners.map((c) => addPoint(s, c));
  return { points, lines: points.map((a, i) => addCurve(s, { type: "line", a, b: points[(i + 1) % points.length] })) };
}

const extrude = (sketch: Sketch): ExtrudeFeature => ({
  id: "f", name: "drawn", type: "extrude", plane: "XY", offset: 0, center: [0, 0],
  profile: { kind: "sketch", sketch }, distance: 10, op: "new",
});

describe("solver", () => {
  it("squares up a crooked rectangle and counts what is left to decide", () => {
    const s = emptySketch();
    const { points, lines } = polygon(s, [[1, 1], [21, 2], [20, 12], [0, 10]]);
    addRule(s, "horizontal", [lines[0]]);
    addRule(s, "horizontal", [lines[2]]);
    addRule(s, "vertical", [lines[1]]);
    addRule(s, "vertical", [lines[3]]);
    expect(solver.solve(s, {}).freedom).toBe(4);
    addRule(s, "length", [lines[0]], 30);
    s.rules.at(-1)!.value = "w * 2";
    addRule(s, "length", [lines[1]], 8);
    mergePoints(s, points[0], ORIGIN);
    const { sketch, freedom, redundant } = solver.solve(s, { w: 15 });
    expect([freedom, redundant]).toEqual([0, []]);
    expect(at(sketch, points[2])[0]).toBeCloseTo(30, 6);
    expect(at(sketch, points[2])[1]).toBeCloseTo(8, 6);
  });

  it("knows every rule", () => {
    const s = emptySketch();
    const { points, lines } = polygon(s, [[0, 0], [20, 1], [22, 14], [1, 12]]);
    const hub = addPoint(s, [40, 1]);
    const circle = addCurve(s, { type: "circle", c: hub, r: 4 });
    const [c, a, b] = [[60, 0], [66, 0], [60, 6]].map((p) => addPoint(s, p as Vec2));
    const arc = addCurve(s, { type: "arc", c, a, b });
    addRule(s, "fixed", [points[0]]);
    addRule(s, "perpendicular", [lines[0], lines[1]]);
    addRule(s, "parallel", [lines[0], lines[2]]);
    addRule(s, "equal", [lines[0], lines[1]]);
    addRule(s, "on", [hub, X_AXIS]);
    addRule(s, "equal", [circle, arc]);
    addRule(s, "radius", [arc], 5);
    addRule(s, "tangent", [circle, lines[1]]);
    addRule(s, "horizontal", [c, a]);
    addRule(s, "vertical", [c, b]);
    addRule(s, "distance", [c, lines[1]], 40);
    addRule(s, "angle", [lines[3], lines[0]].reverse(), 80);
    const { sketch: r, redundant } = solver.solve(s, {});
    expect(redundant).toEqual([]);
    expect((curveOf(r, circle) as { r: number }).r).toBeCloseTo(5, 5);
    expect(at(r, hub)[1]).toBeCloseTo(0, 5);
    expect(at(r, points[0])).toEqual([0, 0]);
    expect(dist(at(r, points[0]), at(r, points[1]))).toBeCloseTo(dist(at(r, points[1]), at(r, points[2])), 5);
    const [u, v] = [at(r, points[1]), at(r, points[3])];
    expect((Math.atan2(v[1], v[0]) - Math.atan2(u[1], u[0])) * 180 / Math.PI).toBeCloseTo(80, 4);
  });

  it("keeps arcs smooth where they meet a line or another arc", () => {
    const s = emptySketch();
    const [p, q, c, e, c2, f] = ([[0, 0], [20, 1], [21, 10], [21, 19], [20, 30], [31, 29]] as Vec2[]).map((v) => addPoint(s, v));
    const line = addCurve(s, { type: "line", a: p, b: q });
    const arc = addCurve(s, { type: "arc", c, a: q, b: e });
    const back = addCurve(s, { type: "arc", c: c2, a: e, b: f });
    addRule(s, "tangent", [arc, line]);
    addRule(s, "tangent", [arc, back]);
    const { sketch: r, redundant } = solver.solve(s, {});
    expect(redundant).toEqual([]);
    const along = [at(r, q)[0] - at(r, p)[0], at(r, q)[1] - at(r, p)[1]];
    const out = [at(r, q)[0] - at(r, c)[0], at(r, q)[1] - at(r, c)[1]];
    expect(along[0] * out[0] + along[1] * out[1]).toBeCloseTo(0, 4);
    const radii = radiusOf(r, curveOf(r, arc) as never) + radiusOf(r, curveOf(r, back) as never);
    expect(dist(at(r, c), at(r, c2))).toBeCloseTo(radii, 4);
  });

  it("refuses contradictions and reports repeats", () => {
    const s = emptySketch();
    const { lines } = polygon(s, [[0, 0], [20, 0], [20, 10], [0, 10]]);
    addRule(s, "horizontal", [lines[0]]);
    const repeat = addRule(s, "horizontal", [lines[0]]);
    expect(solver.solve(s, {}).redundant).toEqual([repeat.id]);
    s.rules.pop();
    addRule(s, "length", [lines[0]], 20);
    addRule(s, "length", [lines[0]], 25);
    expect(() => solver.solve(s, {})).toThrow(SketchError);
    s.rules.pop();
    s.rules.at(-1)!.value = "nope";
    expect(() => solver.solve(s, {})).toThrow(/Unknown parameter 'nope'/);
  });

  it("follows a pull as far as the rules let it", () => {
    const s = emptySketch();
    const p = addPoint(s, [10, 0]);
    const line = addCurve(s, { type: "line", a: ORIGIN, b: p });
    addRule(s, "length", [line], 10);
    const { sketch, freedom } = solver.solve(s, {}, { points: [{ id: p, to: [0, 30] }] });
    expect(freedom).toBe(1);
    expect(at(sketch, p)[0]).toBeCloseTo(0, 2);
    expect(at(sketch, p)[1]).toBeCloseTo(10, 2);
    const circle = addCurve(s, { type: "circle", c: p, r: 3 });
    const pulled = solver.solve(s, {}, { radius: { id: circle, r: 7 } }).sketch;
    expect((curveOf(pulled, circle) as { r: number }).r).toBeCloseTo(7, 3);
  });
});

describe("outlines", () => {
  it("finds holes, islands and gaps", () => {
    const s = emptySketch();
    polygon(s, [[-20, -20], [20, -20], [20, 20], [-20, 20]]);
    const center = addPoint(s, [0, 0]);
    addCurve(s, { type: "circle", c: center, r: 10 });
    addCurve(s, { type: "circle", c: center, r: 5 });
    const [a, b] = [addPoint(s, [30, 0]), addPoint(s, [40, 0])];
    addCurve(s, { type: "line", a, b });
    const areas = areasOf(s);
    expect(areas.map((x) => x.holes.length).sort()).toEqual([0, 1]);
    expect(looseEnds(s)).toEqual([a, b]);
  });

  it("explains what is wrong", () => {
    expect(() => areasOf(emptySketch())).toThrow(/empty/);
    const bow = emptySketch();
    polygon(bow, [[0, 0], [10, 10], [10, 0], [0, 10]]);
    expect(() => areasOf(bow)).toThrow(/cross/);
    const divided = emptySketch();
    const { points, lines } = polygon(divided, [[0, 0], [10, 0], [10, 10], [0, 10]]);
    addCurve(divided, { type: "line", a: points[0], b: points[2] });
    expect(() => areasOf(divided)).toThrow(/construction/);
    removeItems(divided, new Set([lines[0], divided.curves.at(-1)!.id]));
    expect(() => areasOf(divided)).toThrow(/closed/);
  });
});

describe("building", () => {
  it("extrudes a drawn shape with a hole, driven by a parameter", () => {
    const s = emptySketch();
    const { points, lines } = polygon(s, [[0, 0], [20, 0], [20, 10], [0, 10]]);
    mergePoints(s, points[0], ORIGIN);
    for (const i of [0, 2]) addRule(s, "horizontal", [lines[i]]);
    for (const i of [1, 3]) addRule(s, "vertical", [lines[i]]);
    addRule(s, "length", [lines[0]]).value = "wide";
    addRule(s, "length", [lines[1]], 10);
    const c = addPoint(s, [6, 5]);
    const hole = addCurve(s, { type: "circle", c, r: 2 });
    addRule(s, "diameter", [hole], 4);
    const doc = emptyDocument();
    doc.parameters = [{ id: "p", name: "wide", expr: 40 }];
    doc.features = [extrude(s)];
    const r = buildDocument(doc);
    expect(r.status[0]).toMatchObject({ ok: true });
    expect(measureVolume(r.shape!)).toBeCloseTo((400 - 4 * Math.PI) * 10, 2);
    renameParameter(doc, "wide", "broad");
    expect(JSON.stringify(doc)).not.toContain("wide");
    expect(buildDocument(doc).status[0].ok).toBe(true);
  });

  it("puts a sketch in the middle of a face, holes or not, and stops before it", () => {
    const doc = emptyDocument();
    const box: ExtrudeFeature = { ...extrude(emptySketch()), id: "box", profile: { kind: "rect", width: 40, height: 20, cornerRadius: 0 } };
    const hole: ExtrudeFeature = { ...box, id: "hole", center: [12, 3], profile: { kind: "circle", radius: 4 }, op: "cut" };
    const top = { face: { kind: "PLANE", at: [0.5, 0.5, 1], dir: [0, 0, 1] } } as const;
    doc.features = [box, hole, { ...extrude(emptySketch()), plane: structuredClone(top) as never, center: [2, 0] }, { ...box, id: "after" }];
    const r = buildDocument(doc, "f");
    expect(r.frame!.origin.map((v) => +v.toFixed(6))).toEqual([2, 0, 10]);
    expect([r.frame!.x, r.frame!.y, r.frame!.z]).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    expect(measureVolume(r.shape!)).toBeCloseTo((800 - 16 * Math.PI) * 10, 2);
  });

  it("extrudes arcs and separate shapes, and mentions loose lines", () => {
    const s = emptySketch();
    const [c, a, b] = [[0, 0], [10, 0], [-10, 0]].map((p) => addPoint(s, p as Vec2));
    addCurve(s, { type: "arc", c, a, b });
    addCurve(s, { type: "line", a: b, b: a });
    addCurve(s, { type: "circle", c: addPoint(s, [30, 0]), r: 5 });
    addCurve(s, { type: "line", a: addPoint(s, [50, 0]), b: addPoint(s, [60, 0]) });
    const doc = emptyDocument();
    doc.features = [extrude(s)];
    const r = buildDocument(doc);
    expect(r.status[0].error).toBeUndefined();
    expect(measureVolume(r.shape!)).toBeCloseTo((50 * Math.PI + 25 * Math.PI) * 10, 2);
    expect(r.status[0].warning).toMatch(/not closed/);
  });
});
