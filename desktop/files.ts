// Documents and exports live in one folder, so the app can show its own file
// list. The system's file dialogs would not be visible in the headset.
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const TYPES = [".vrcad.json", ".step", ".stl"];

function safe(name: unknown): string {
  if (typeof name !== "string" || !TYPES.some((t) => name.endsWith(t)) || /[\\/:*?"<>|\0]/.test(name) || name.startsWith(".")) {
    throw new Error("That file name cannot be used");
  }
  return name;
}

export class Files {
  constructor(private folder: string) {}

  async list(): Promise<string[]> {
    await mkdir(this.folder, { recursive: true });
    const names = (await readdir(this.folder)).filter((n) => n.endsWith(".vrcad.json"));
    const dated = await Promise.all(names.map(async (n) => ({ n, at: (await stat(join(this.folder, n))).mtimeMs })));
    return dated.sort((a, b) => b.at - a.at).map((x) => x.n);
  }

  read(name: unknown): Promise<string> {
    return readFile(join(this.folder, safe(name)), "utf8");
  }

  /** Writes beside the old file first, so a crash cannot leave half a document. */
  async write(name: unknown, data: unknown): Promise<string> {
    if (typeof data !== "string" && !(data instanceof Uint8Array)) throw new Error("Nothing to write");
    await mkdir(this.folder, { recursive: true });
    const path = join(this.folder, safe(name));
    await writeFile(path + ".tmp", data);
    await rename(path + ".tmp", path);
    return path;
  }
}
