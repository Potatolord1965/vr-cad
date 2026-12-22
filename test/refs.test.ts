import { beforeAll, describe, expect, it } from "vitest";
import { measureVolume } from "replicad";
import { initOC } from "./oc";
import { buildDocument } from "../src/kernel/build";
import { meshShape, type MeshData } from "../src/kernel/mesh";
import { applyPicks, createFeature, sampleDocument } from "../src/model/document";
import type { CadDocument, ExtrudeFeature, GeoRef } from "../src/model/types";

beforeAll(() => initOC(), 60_000);

function build(doc: CadDocument) {
  const r = buildDocument(doc);
  expect(r.status.filter((s) => !s.ok)).toEqual([]);
  return { ...r, mesh: meshShape(r.shape, "fine", r.owners) };
}

const middle = (mesh: MeshData, ref: GeoRef) =>
  ref.at.map((v, i) => mesh.bounds![0][i] + v * (mesh.bounds![1][i] - mesh.bounds![0][i]));

const featureNames = (doc: CadDocument) => Object.fromEntries(doc.features.map((f) => [f.id, f.name]));

describe("mesh pieces", () => {
  it("covers every triangle and edge point once", () => {
    const { mesh } = build(sampleDocument());
    expect(mesh.faces.reduce((n, f) => n + f.count, 0)).toBe(mesh.indices.length);
    expect(mesh.edges.reduce((n, e) => n + e.count, 0)).toBe(mesh.edgePoints.length / 3);
    expect(mesh.faces.every((f) => f.borders!.length > 0)).toBe(true);
    for (const list of [mesh.faces, mesh.edges]) {
      list.slice(1).forEach((piece, i) => expect(piece.start).toBe(list[i].start + list[i].count));
    }
  });

  it("knows which feature made each face", () => {
    const doc = sampleDocument();
    const names = featureNames(doc);
    const { mesh } = build(doc);
    const owner = (test: (at: number[], ref: GeoRef) => boolean) =>
      [...new Set(mesh.faces.filter((f) => test(middle(mesh, f.ref), f.ref)).map((f) => names[f.owner!]))];
    expect(owner(([, , z], r) => z === 0 && r.kind === "PLANE")).toEqual(["Base"]);
    expect(owner(([, , z], r) => z === 20 && r.kind === "PLANE")).toEqual(["Boss"]);
    expect(owner(([x], r) => Math.abs(x) > 25 && r.kind === "CYLINDRE")).toContain("Round corners");
    expect(mesh.faces.every((f) => f.owner)).toBe(true);
  });
});

describe("picks", () => {
  const plate = () => {
    const doc = sampleDocument();
    doc.features = [doc.features[0]];
    return doc;
  };
  const topFace = (mesh: MeshData) => mesh.faces.find((f) => f.ref.dir[2] > 0.9)!.ref;

  it("fillets one picked edge and keeps to it when the part grows", () => {
    const doc = plate();
    const { mesh, shape } = build(doc);
    const before = measureVolume(shape!);
    const edge = mesh.edges.find((e) => {
      const [x, , z] = middle(mesh, e.ref);
      return x === 30 && z === 8;
    })!.ref;
    const fillet = createFeature("fillet", 1);
    applyPicks(fillet, { faces: [], edges: [edge] });
    doc.features.push(fillet);
    const removed = (1 - Math.PI / 4) * 40; // radius 1 along the 40 mm depth
    expect(before - measureVolume(build(doc).shape!)).toBeCloseTo(removed, 3);
    doc.parameters.find((p) => p.name === "width")!.expr = 200;
    doc.parameters.find((p) => p.name === "thickness")!.expr = 30;
    expect(200 * 40 * 30 - measureVolume(build(doc).shape!)).toBeCloseTo(removed, 3);
  });

  it("rounds the top edge of the whole sample", () => {
    const doc = sampleDocument();
    const { mesh } = build(doc);
    const edge = mesh.edges.find((e) => {
      const [, y, z] = middle(mesh, e.ref);
      return Math.abs(y + 20) < 1e-6 && Math.abs(z - 8) < 1e-6;
    })!.ref;
    const fillet = createFeature("fillet", 5);
    applyPicks(fillet, { faces: [], edges: [edge] });
    doc.features.push(fillet);
    expect(build(doc).mesh.faces.length).toBeGreaterThan(mesh.faces.length);
  });

  it("extrudes outwards from a picked face and follows it", () => {
    const doc = plate();
    const boss = createFeature("extrude", 1) as ExtrudeFeature;
    applyPicks(boss, { faces: [topFace(build(doc).mesh)], edges: [] });
    doc.features.push(boss);
    expect(build(doc).mesh.bounds![1][2]).toBeCloseTo(18);
    doc.parameters.find((p) => p.name === "thickness")!.expr = 20;
    expect(build(doc).mesh.bounds![1][2]).toBeCloseTo(30);
  });

  it("extrudes sideways from a side face", () => {
    const doc = plate();
    const side = build(doc).mesh.faces.find((f) => f.ref.dir[0] < -0.9)!.ref;
    const peg = createFeature("extrude", 1) as ExtrudeFeature;
    peg.profile = { kind: "circle", radius: 2 };
    applyPicks(peg, { faces: [side], edges: [] });
    doc.features.push(peg);
    expect(build(doc).mesh.bounds![0][0]).toBeCloseTo(-40);
  });

  it("cuts into a picked face", () => {
    const doc = plate();
    const { mesh, shape } = build(doc);
    const before = measureVolume(shape!);
    const hole = createFeature("extrude", 1) as ExtrudeFeature;
    hole.op = "cut";
    hole.profile = { kind: "circle", radius: 2 };
    hole.distance = 5;
    applyPicks(hole, { faces: [topFace(mesh)], edges: [] });
    doc.features.push(hole);
    expect(before - measureVolume(build(doc).shape!)).toBeCloseTo(Math.PI * 4 * 5, 3);
  });

  it("opens a shell at a picked face", () => {
    const doc = plate();
    const { mesh } = build(doc);
    const shell = createFeature("shell", 1);
    applyPicks(shell, { faces: [mesh.faces.find((f) => f.ref.dir[0] > 0.9)!.ref], edges: [] });
    doc.features.push(shell);
    const volume = measureVolume(build(doc).shape!);
    expect(volume).toBeCloseTo(60 * 40 * 8 - 59 * 38 * 6, 1);
  });

  it("says so when a pick is gone", () => {
    const doc = plate();
    const fillet = createFeature("fillet", 1);
    applyPicks(fillet, { faces: [], edges: [{ kind: "CIRCLE", at: [0.5, 0.5, 1], dir: [1, 0, 0] }] });
    doc.features.push(fillet);
    expect(buildDocument(doc).status[1].error).toMatch(/Pick the edges again/);
  });
});
