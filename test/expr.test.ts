import { describe, it, expect } from "vitest";
import { evaluate, references } from "../src/model/expr";

describe("expr", () => {
  it("does arithmetic with precedence", () => {
    expect(evaluate("1 + 2 * 3")).toBe(7);
    expect(evaluate("(1 + 2) * 3")).toBe(9);
    expect(evaluate("2 ^ 3 ^ 2")).toBe(512);
    expect(evaluate("-2 ^ 2")).toBe(-4);
    expect(evaluate("10 / 4")).toBe(2.5);
  });
  it("uses scope, constants and functions", () => {
    expect(evaluate("w / 2 + max(a, 3)", { w: 10, a: 1 })).toBe(8);
    expect(evaluate("cos(60)")).toBeCloseTo(0.5);
    expect(evaluate("2 * pi")).toBeCloseTo(Math.PI * 2);
  });
  it("rejects bad input", () => {
    expect(() => evaluate("1 +")).toThrow();
    expect(() => evaluate("foo")).toThrow(/Unknown parameter/);
    expect(() => evaluate("alert(1)")).toThrow(/Unknown function/);
    expect(() => evaluate("1/0")).toThrow(/finite/);
    expect(() => evaluate("1 2")).toThrow();
  });
  it("lists references", () => {
    expect(references("a + sin(b) * pi").sort()).toEqual(["a", "b"]);
  });
});
