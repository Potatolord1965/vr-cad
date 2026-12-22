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
