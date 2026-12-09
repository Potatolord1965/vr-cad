import { describe, it, expect } from "vitest";
import { resolveParameters, sampleDocument, serialize, deserialize, parseExprInput } from "../src/model/document";
import { DocumentStore } from "../src/model/store";

describe("parameters", () => {
  it("resolves out-of-order dependencies", () => {
    const r = resolveParameters([
      { id: "1", name: "b", expr: "a * 2" },
      { id: "2", name: "a", expr: 5 },
    ]);
    expect(r.scope).toEqual({ a: 5, b: 10 });
    expect(r.errors).toEqual({});
  });
  it("reports cycles", () => {
    const r = resolveParameters([
      { id: "1", name: "a", expr: "b" },
      { id: "2", name: "b", expr: "a" },
    ]);
    expect(Object.keys(r.errors).length).toBeGreaterThan(0);
  });
  it("parses numeric input as numbers", () => {
    expect(parseExprInput(" 12.5 ")).toBe(12.5);
    expect(parseExprInput("w/2")).toBe("w/2");
  });
});

describe("serialization", () => {
  it("round-trips and keeps ids", () => {
    const d = sampleDocument();
    const back = deserialize(serialize(d));
    expect(back.features.map((f) => f.id)).toEqual(d.features.map((f) => f.id));
  });
  it("rejects foreign json", () => {
    expect(() => deserialize("{}")).toThrow();
  });
});

describe("store", () => {
  it("undoes, redoes and coalesces", () => {
    const s = new DocumentStore(sampleDocument());
    const name = s.doc.name;
    s.update((d) => { d.name = "A"; });
    s.update((d) => { d.name = "B"; }, "drag");
    s.update((d) => { d.name = "C"; }, "drag");
    expect(s.doc.name).toBe("C");
    s.undo();
    expect(s.doc.name).toBe("A");
    s.undo();
    expect(s.doc.name).toBe(name);
    s.redo();
    expect(s.doc.name).toBe("A");
  });
});

import { getPrimary, setPrimary } from "../src/model/primary";
describe("primary value", () => {
  it("edits the referenced parameter instead of breaking the link", () => {
    const d = sampleDocument();
    const base = d.features[0];
    const pv = getPrimary(d, base, { thickness: 8 })!;
    expect(pv.target.kind).toBe("param");
    setPrimary(d, pv, 12);
    expect(d.parameters.find((p) => p.name === "thickness")!.expr).toBe(12);
    expect((d.features[0] as any).distance).toBe("thickness");
  });
  it("clamps feature values", () => {
    const d = sampleDocument();
    const fillet = d.features[1];
    const pv = getPrimary(d, fillet, {})!;
    setPrimary(d, pv, -5);
    expect((d.features[1] as any).radius).toBe(0.05);
  });
});

import { renameParameter, isValidParamName } from "../src/model/document";
describe("rename parameter", () => {
  it("rewrites references but not functions or other names", () => {
    const d = sampleDocument();
    d.parameters.push({ id: "x", name: "holes", expr: "max(hole, 2) + hole" });
    renameParameter(d, "hole", "bore_d");
    expect(d.parameters.find((p) => p.id === "x")!.expr).toBe("max(bore_d, 2) + bore_d");
    expect(JSON.stringify(d.features)).toContain("bore_d * 1.6");
    expect(d.parameters.some((p) => p.name === "holes")).toBe(true);
  });
  it("rejects reserved names", () => {
    expect(isValidParamName("cut")).toBe(false);
    expect(isValidParamName("w2")).toBe(true);
  });
});
