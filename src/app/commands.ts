// Every command, once. The window's toolbar and the one on the forearm are
// both made from this list.
import type { FeatureType, Profile } from "../model/types";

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
    command(`${prefix}-rect`, "Box", `${does} a box ${where}`, "Sketcher_CreateRectangle", { type: "extrude", op, shape: "rect" }),
    command(`${prefix}-circle`, op ? "Hole" : "Cylinder", `${does} a ${op ? "round hole" : "cylinder"} ${where}`, "Sketcher_CreateCircle", { type: "extrude", op, shape: "circle" }),
    command(`${prefix}-polygon`, "Hexagon", `${does} a hexagon ${where}`, "Sketcher_CreateHexagon", { type: "extrude", op, shape: "polygon" }),
    command(`${prefix}-slot`, "Slot", `${does} a slot shape ${where}`, "Sketcher_CreateSlot", { type: "extrude", op, shape: "slot" }),
    command(`${prefix}-revolve`, op ? "Groove" : "Revolve", `${does} a shape turned around an axis`, op ? "PartDesign_Groove" : "PartDesign_Revolution", { type: "revolve", op }),
  ];
};

export const GROUPS: { title: string; commands: Command[] }[] = [
  { title: "Add", commands: shapes() },
  { title: "Cut", commands: shapes("cut") },
  {
    title: "Modify",
    commands: [
      command("fillet", "Fillet", "Round the picked edges", "PartDesign_Fillet", { type: "fillet" }),
      command("chamfer", "Chamfer", "Bevel the picked edges", "PartDesign_Chamfer", { type: "chamfer" }),
      command("shell", "Shell", "Hollow the body, open at the picked face", "PartDesign_Thickness", { type: "shell" }),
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
    groups: await Promise.all(GROUPS.map(async (g) => ({ title: g.title, commands: await plain(g.commands) }))),
    fixed: await plain(FIXED),
  };
}
