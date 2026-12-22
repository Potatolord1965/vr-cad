import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Sketch } from "../src/model/types";
import { SketchEditor, niceStep } from "../src/sketch/editor";
import { at, emptySketch, outline, type Vec2 } from "../src/sketch/geometry";
import { areasOf } from "../src/sketch/profile";
import { SketchSolver } from "../src/sketch/solve";

let solver: SketchSolver;
beforeAll(async () => { solver = await SketchSolver.load(); });

let sketch: Sketch;
let stored: number;
let editor: SketchEditor;
beforeEach(() => {
  sketch = emptySketch();
  stored = 0;
  editor = new SketchEditor(solver, {
    sketch: () => sketch, scope: () => ({ w: 30 }), changed: () => {},
    store: (s) => { sketch = s; stored++; editor.refresh(); },
  });
});

const REACH = 1.5;
const click = (...spots: Vec2[]) => {
  for (const p of spots) for (const action of ["move", "down", "up"] as const) editor.pointer(action, p, REACH);
};
const drag = (...path: Vec2[]) => {
  editor.pointer("move", path[0], REACH);
  editor.pointer("down", path[0], REACH);
  for (const p of path.slice(1)) editor.pointer("move", p, REACH);
  editor.pointer("up", path.at(-1)!, REACH);
};
/** Many small steps through the given spots, as a pen makes them. */
const trace = (...corners: Vec2[]): Vec2[] => corners.slice(1).flatMap((b, i) =>
  Array.from({ length: 20 }, (_, k): Vec2 => [corners[i][0] + ((b[0] - corners[i][0]) * k) / 19, corners[i][1] + ((b[1] - corners[i][1]) * k) / 19]));
const rules = () => sketch.rules.map((r) => r.type).sort();
const select = (...spots: Vec2[]) => { editor.setTool("select"); editor.selection.clear(); click(...spots); };

describe("tools", () => {
  it("draws a chain of lines that closes, with level and upright lines kept so", () => {
    editor.setTool("line");
    click([0.3, -0.2], [30.2, 0.4], [30.1, 19.6], [0.5, 0.3]);
    expect(sketch.curves).toHaveLength(3);
    expect(sketch.points).toHaveLength(2); // the first corner is the origin
    expect(rules()).toEqual(["on", "vertical"]); // on the X axis, which is level
    expect(areasOf(sketch)).toHaveLength(1);
    click([50, 5], [60, 9], [60, 9]);
    expect(sketch.curves).toHaveLength(4);
  });

  it("draws by dragging too", () => {
    editor.setTool("rect");
    drag([5, 5], [12, 9], [25, 15]);
    expect(rules()).toEqual(["horizontal", "horizontal", "vertical", "vertical"]);
    expect(editor.freedom).toBe(4);
    editor.setTool("circle");
    drag([15, 10], [18, 10]);
    expect(sketch.curves.at(-1)).toMatchObject({ type: "circle", r: 3 });
    expect(areasOf(sketch)[0].holes).toHaveLength(1);
    expect(stored).toBe(2);
  });

  it("draws an arc through a spot on either side", () => {
    for (const side of [1, -1]) {
      editor.setTool("arc");
      click([0, 40 * side], [20, 40 * side], [10, 50 * side]);
      const middle = outline(sketch, sketch.curves.at(-1)!).map((p) => p[1] * side);
      expect(Math.max(...middle)).toBeCloseTo(50, 0);
      expect(Math.min(...middle)).toBeCloseTo(40, 0);
    }
  });

  it("turns a wobbly pen stroke into a rectangle with rules", () => {
    editor.setTool("pen");
    drag(...trace([10, 10], [41, 11.5], [40, 30], [9.4, 29], [10.5, 11]));
    expect(sketch.curves.map((c) => c.type)).toEqual(["line", "line", "line", "line"]);
    expect(rules()).toEqual(["horizontal", "horizontal", "vertical", "vertical"]);
    expect(sketch.points.every((p) => Number.isInteger(p.x) && Number.isInteger(p.y))).toBe(true);
    expect(areasOf(sketch)).toHaveLength(1);
  });

  it("joins a pen stroke to what is there", () => {
    editor.setTool("line");
    click([0, 0], [20, 0], [20, 0]);
    editor.setTool("pen");
    drag(...Array.from({ length: 40 }, (_, i): Vec2 => [10 + 10.3 * Math.cos((i / 39) * Math.PI), 10.3 * Math.sin((i / 39) * Math.PI)]));
    expect(sketch.curves.map((c) => c.type)).toEqual(["line", "arc"]);
    expect(areasOf(sketch)).toHaveLength(1);
  });

  it("asks for more than a dot", () => {
    drag([1, 1], [1.2, 1]);
    expect(editor.hint).toMatch(/too short/);
    expect(stored).toBe(0);
  });
});

describe("changing", () => {
  beforeEach(() => { editor.setTool("rect"); click([5, 5], [25, 15]); });

  it("adds dimensions that can be formulas, and settles the sketch", () => {
    select([15, 5]);
    editor.constrain("dimension");
    expect(editor.dimension).toMatchObject({ type: "length", value: 20 });
    select([25, 10]);
    editor.constrain("dimension");
    select([5, 5], [0, 0]);
    editor.constrain("join");
    expect(editor.freedom).toBe(0);
    expect(editor.view().curves.filter((c) => c.color === "#7ee787")).toHaveLength(4);
    sketch = structuredClone(sketch);
    sketch.rules.find((r) => r.value === 20)!.value = "w";
    const solved = solver.solve(sketch, { w: 30 }).sketch;
    expect(Math.max(...solved.points.map((p) => at(solved, p.id)[0]))).toBeCloseTo(30, 5);
    editor.refresh();
    expect(editor.view().labels.map((l) => l.text)).toContain("30 fx");
  });

  it("refuses rules that repeat or contradict, and says so", () => {
    const before = sketch;
    select([15, 5], [15, 15]);
    editor.constrain("parallel");
    expect(editor.hint).toMatch(/already/);
    select([15, 5]);
    editor.constrain("vertical");
    expect(editor.hint).toMatch(/contradict|cannot/);
    select([15, 5]);
    editor.constrain("tangent");
    expect(editor.hint).toMatch(/Select an arc/);
    expect(sketch).toBe(before);
  });

  it("measures angles, gaps and radii", () => {
    editor.setTool("line");
    click([40, 0], [60, 0], [60, 0]);
    click([40, 0], [55, 15], [55, 15]);
    select([50, 0], [47, 7]);
    editor.constrain("dimension");
    expect(editor.dimension).toMatchObject({ type: "angle", value: 45 });
    select([15, 5], [15, 15]);
    editor.constrain("dimension");
    expect(editor.dimension).toMatchObject({ type: "distance", value: 10 });
    editor.setTool("circle");
    click([15, 10], [18, 10]);
    select([18, 10]);
    editor.constrain("dimension");
    expect(editor.dimension).toMatchObject({ type: "diameter", value: 6 });
  });

  it("drags within the rules, as one step", () => {
    editor.setTool("select");
    const count = stored;
    drag([25, 15], [27, 16], [32, 20]);
    expect(stored).toBe(count + 1);
    const xs = sketch.points.map((p) => Math.round(p.x));
    expect(new Set(xs)).toEqual(new Set([5, 32]));
    expect(editor.selection.size).toBe(0);
  });

  it("deletes lines with their rules, and labels alone", () => {
    const [label] = editor.view().labels;
    select([label.x, label.y]);
    editor.deleteSelected();
    expect(sketch.rules).toHaveLength(3);
    expect(sketch.curves).toHaveLength(4);
    select([15, 5]);
    editor.deleteSelected();
    expect(sketch.curves).toHaveLength(3);
    expect(sketch.rules.every((r) => sketch.curves.some((c) => c.id === r.of[0]))).toBe(true);
    expect(editor.view().dots.filter((d) => d.color === "#ff7b72")).toHaveLength(2);
  });

  it("leaves construction lines out of the outline", () => {
    editor.setTool("line");
    click([5, 5], [25, 15], [25, 15]);
    expect(() => areasOf(sketch)).toThrow();
    select([15, 10]);
    editor.toggleConstruction();
    expect(areasOf(sketch)).toHaveLength(1);
  });

  it("forgets things that undo took away", () => {
    editor.setTool("line");
    click([25, 15], [40, 30]);
    sketch = emptySketch();
    editor.refresh();
    expect(() => { click([1, 1], [9, 9]); editor.view(); }).not.toThrow();
  });
});

it("steps in round numbers", () => {
  expect([0.03, 0.7, 1.5, 2, 49].map(niceStep).map((n) => +n.toFixed(5))).toEqual([0.02, 0.5, 1, 2, 20]);
});
