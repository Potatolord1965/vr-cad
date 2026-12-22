// Every command, once. The window's toolbar and the one on the forearm are
// both made from this list.
import type { FeatureType, Profile } from "../model/types";
import type { ConstraintCommand, Tool } from "../sketch/editor";

const urls = import.meta.glob<string>("../icons/*.svg", { query: "?url", import: "default", eager: true });

export interface Command {
  name: string;
  label: string;
  tip: string;
  icon: string;
  /** Adds a feature. */
  add?: { type: FeatureType; op?: "cut"; shape?: Profile["kind"] };
}

const command = (name: string, label: string, tip: string, icon: string, add?: Command["add"]): Command =>
  ({ name, label, tip, icon: urls[`../icons/${icon}.svg`], add });

const shapes = (op?: "cut"): Command[] => {
  const [prefix, does] = op ? ["cut", "Cut"] : ["add", "Add"];
  const where = "on the picked flat face";
  return [
    command(`${prefix}-sketch`, "Draw", `Draw a shape to ${does.toLowerCase()} ${where}`, "Sketcher_NewSketch", { type: "extrude", op, shape: "sketch" }),
    command(`${prefix}-rect`, "Box", `${does} a box ${where}`, "Sketcher_CreateRectangle", { type: "extrude", op, shape: "rect" }),
    command(`${prefix}-circle`, op ? "Hole" : "Cylinder", `${does} a ${op ? "round hole" : "cylinder"} ${where}`, "Sketcher_CreateCircle", { type: "extrude", op, shape: "circle" }),
    command(`${prefix}-polygon`, "Hexagon", `${does} a hexagon ${where}`, "Sketcher_CreateHexagon", { type: "extrude", op, shape: "polygon" }),
    command(`${prefix}-slot`, "Slot", `${does} a slot shape ${where}`, "Sketcher_CreateSlot", { type: "extrude", op, shape: "slot" }),
    command(`${prefix}-revolve`, op ? "Groove" : "Revolve", `${does} a shape turned around an axis`, op ? "PartDesign_Groove" : "PartDesign_Revolution", { type: "revolve", op }),
  ];
};

const tool = (name: Tool, label: string, tip: string, icon: string) => command(`tool-${name}`, label, tip, icon);
const rule = (name: ConstraintCommand, label: string, tip: string, icon: string) =>
  command(`rule-${name}`, label, tip, `Constraint_${icon}`);

export interface Group {
  title: string;
  /** Shown while a sketch is open, instead of the others. */
  sketch?: boolean;
  commands: Command[];
}

export const GROUPS: Group[] = [
  { title: "Add", commands: shapes() },
  { title: "Cut", commands: shapes("cut") },
  {
    title: "Modify",
    commands: [
      command("fillet", "Fillet", "Round the picked edges", "PartDesign_Fillet", { type: "fillet" }),
      command("chamfer", "Chamfer", "Bevel the picked edges", "PartDesign_Chamfer", { type: "chamfer" }),
      command("shell", "Shell", "Hollow the body, open at the picked face", "PartDesign_Thickness", { type: "shell" }),
      command("edit-sketch", "Edit sketch", "Change the drawn shape of the selected feature", "Sketcher_EditSketch"),
      command("suppress", "Suppress", "Turn the selected feature off or on", "feature_suppressed"),
      command("delete", "Delete", "Delete the selected feature", "edit-delete"),
    ],
  },
  {
    title: "File",
    commands: [
      command("new", "New", "Start a new document", "document-new"),
      command("open", "Open", "Open a document", "document-open"),
      command("save", "Save", "Save the document (Ctrl+S)", "document-save"),
      command("export-step", "STEP", "Export for other CAD programs", "Std_Export"),
      command("export-stl", "STL", "Export for 3D printing", "Std_Export"),
    ],
  },
  {
    title: "View",
    commands: [
      command("view-iso", "Corner", "Look from a corner", "view-axonometric"),
      command("view-top", "Top", "Look from the top", "view-top"),
      command("view-front", "Front", "Look from the front", "view-front"),
      command("view-right", "Right", "Look from the right", "view-right"),
    ],
  },
  {
    title: "Draw",
    sketch: true,
    commands: [
      command("sketch-finish", "Finish", "Close the sketch and build the shape (Enter)", "Sketcher_LeaveSketch"),
      tool("pen", "Pen", "Draw freehand. Strokes turn into lines, arcs and circles", "edit-edit"),
      tool("line", "Line", "Draw lines end to end", "Sketcher_CreatePolyline"),
      tool("arc", "Arc", "Draw an arc through three spots", "Sketcher_Create3PointArc"),
      tool("circle", "Circle", "Draw a circle", "Sketcher_CreateCircle"),
      tool("rect", "Box", "Draw a rectangle", "Sketcher_CreateRectangle"),
      tool("select", "Select", "Select and drag (Esc)", "edit-select-all"),
      command("sketch-delete", "Delete", "Delete what is selected", "edit-delete"),
      command("sketch-construction", "Guide", "Turn the selected lines into guides that are not part of the shape, or back", "Sketcher_ToggleConstruction"),
      command("sketch-face", "Face it", "Look straight at the sketch", "view-front"),
    ],
  },
  {
    title: "Constrain",
    sketch: true,
    commands: [
      rule("dimension", "Size", "Give the selected lines, circle or points a size", "Dimension"),
      rule("horizontal", "Level", "Make the selected lines horizontal", "Horizontal"),
      rule("vertical", "Upright", "Make the selected lines vertical", "Vertical"),
      rule("parallel", "Parallel", "Make the selected lines parallel", "Parallel"),
      rule("perpendicular", "Square", "Put the selected lines at a right angle", "Perpendicular"),
      rule("equal", "Equal", "Make the selected lines or circles the same size", "EqualLength"),
      rule("tangent", "Tangent", "Let an arc or circle touch a line or another arc smoothly", "Tangent"),
      rule("join", "Join", "Join two points, or put a point on a line", "PointOnPoint"),
      rule("fix", "Fix", "Hold the selected points in place, or let go of them", "Lock"),
    ],
  },
];

export const FIXED: Command[] = [
  command("undo", "Undo", "Undo (Ctrl+Z)", "edit-undo"),
  command("redo", "Redo", "Redo (Ctrl+Shift+Z)", "edit-redo"),
];

export const COMMANDS = new Map([...FIXED, ...GROUPS.flatMap((g) => g.commands)].map((c) => [c.name, c]));

async function pngOf(url: string): Promise<string> {
  const image = new Image(64, 64);
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  canvas.getContext("2d")!.drawImage(image, 0, 0, 64, 64);
  return canvas.toDataURL("image/png").split(",")[1];
}

/** The catalog as the headset wants it, with its icons as PNG. */
export async function headsetToolbar() {
  const plain = (list: Command[]) => Promise.all(list.map(async ({ name, label, tip, icon }) => ({
    name, label, tip, icon: await pngOf(icon),
  })));
  return {
    groups: await Promise.all(GROUPS.map(async (g) => ({ title: g.title, sketch: !!g.sketch, commands: await plain(g.commands) }))),
    fixed: await plain(FIXED),
  };
}
