import { describe, expect, it } from "vitest";
import { dimensionsOf, setDimension } from "../src/app/dimensions";
import { resolveParameters, sampleDocument } from "../src/model/document";

const dimensions = (doc = sampleDocument(), index = 0) =>
  dimensionsOf(doc, doc.features[index], resolveParameters(doc.parameters).scope);

describe("dimensions", () => {
  it("starts with the one people change most", () => {
    expect(dimensions()[0]).toEqual({ name: "Distance", value: 8, unit: "mm", locked: false });
  });

  it("locks computed values", () => {
    const radius = dimensions(sampleDocument(), 2).find((d) => d.name === "Radius");
    expect(radius).toMatchObject({ value: 12.8, locked: true });
  });

  it("changes the parameter behind a field", () => {
    const doc = sampleDocument();
    setDimension(doc, doc.features[0].id, "Distance", 9);
    expect(doc.parameters.find((p) => p.name === "thickness")!.expr).toBe(9);
    expect(doc.features[0]).toMatchObject({ distance: "thickness" });
  });

  it("changes plain numbers and leaves formulas alone", () => {
    const doc = sampleDocument();
    setDimension(doc, doc.features[1].id, "Radius", 4.00001);
    setDimension(doc, doc.features[2].id, "Radius", 1);
    expect(doc.features[1]).toMatchObject({ radius: 4 });
    expect(doc.features[2]).toMatchObject({ profile: { radius: "hole * 1.6" } });
  });
});
