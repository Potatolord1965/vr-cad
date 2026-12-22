import { describe, it, expect, beforeAll } from "vitest";
import { measureVolume } from "replicad";
import { initOC } from "./oc";
import { buildDocument } from "../src/kernel/build";
import { meshShape } from "../src/kernel/mesh";
import { emptyDocument, sampleDocument, createFeature } from "../src/model/document";
import type { CadDocument, ExtrudeFeature } from "../src/model/types";

beforeAll(() => initOC(), 60_000);

const box = (op: ExtrudeFeature["op"], w = 10, d = 10): ExtrudeFeature => ({
  id: "b" + Math.random(), name: "box", type: "extrude", plane: "XY", offset: 0, center: [0, 0],
  profile: { kind: "rect", width: w, height: w, cornerRadius: 0 }, distance: d, op,
});

describe("buildDocument", () => {
  it("builds the sample part with no errors", () => {
    const r = buildDocument(sampleDocument());
    expect(r.status.every((s) => s.ok && !s.warning)).toBe(true);
    expect(r.shape).not.toBeNull();
    const m = meshShape(r.shape);
    expect(m.indices.length).toBeGreaterThan(0);
    expect(m.edgePoints.length).toBeGreaterThan(0);
  });

  it("extrudes with parametric dimensions", () => {
    const doc: CadDocument = emptyDocument();
    doc.parameters = [{ id: "p", name: "s", expr: 10 }];
    doc.features = [{ ...box("new"), profile: { kind: "rect", width: "s", height: "s * 2", cornerRadius: 0 }, distance: "s / 2" }];
    const r = buildDocument(doc);
    expect(measureVolume(r.shape!)).toBeCloseTo(10 * 20 * 5, 3);
  });

  it("cuts, and reports errors without stopping later features", () => {
    const doc = emptyDocument();
    const cutFirst = box("cut");
    doc.features = [cutFirst, box("new", 20), { ...box("cut", 10, 20) }];
    const r = buildDocument(doc);
    expect(r.status[0].ok).toBe(false);
    expect(r.status[1].ok).toBe(true);
    expect(r.status[2].ok).toBe(true);
    expect(measureVolume(r.shape!)).toBeCloseTo(20 * 20 * 10 - 10 * 10 * 10, 3);
  });

  it("respects rollback and suppression", () => {
    const doc = emptyDocument();
    doc.features = [box("new", 20), box("cut", 10, 20)];
    doc.rollback = 0;
    expect(measureVolume(buildDocument(doc).shape!)).toBeCloseTo(4000, 3);
    doc.rollback = null;
    doc.features[1].suppressed = true;
    expect(measureVolume(buildDocument(doc).shape!)).toBeCloseTo(4000, 3);
  });

  it("builds every feature type from defaults", () => {
    const doc = emptyDocument();
    doc.features = [box("new", 30, 20)];
    for (const t of ["chamfer", "fillet", "shell", "revolve"] as const) {
      doc.features.push(createFeature(t, doc.features.length));
    }
    const r = buildDocument(doc);
    r.status.forEach((s, i) => expect(s, doc.features[i].type + ": " + s.error).toMatchObject({ ok: true }));
  });

  it("supports every profile kind", () => {
    const profiles = [
      { kind: "circle", radius: 5 },
      { kind: "polygon", sides: 6, radius: 5 },
      { kind: "slot", length: 20, width: 6 },
      { kind: "rect", width: 10, height: 8, cornerRadius: 2 },
    ] as const;
    for (const profile of profiles) {
      const doc = emptyDocument();
      doc.features = [{ ...box("new"), profile: { ...profile } }];
      const r = buildDocument(doc);
      expect(r.status[0], profile.kind + ": " + r.status[0].error).toMatchObject({ ok: true });
    }
  });

  it("gives readable errors for bad values", () => {
    const doc = emptyDocument();
    doc.features = [{ ...box("new"), distance: "nope" }];
    const r = buildDocument(doc);
    expect(r.status[0].error).toMatch(/Unknown parameter 'nope'/);
  });
});
