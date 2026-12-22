// Opening and saving. On the desktop everything goes to the "VR CAD" folder in
// Documents; in a plain browser, files are downloaded.
import { deserialize, serialize } from "../model/document";
import type { CadDocument } from "../model/types";
import { ask, confirmed, el } from "./dom";

const SUFFIX = ".vrcad.json";
const desktop = window.desktop?.files;

/** A document's name as every system accepts it in a file name. */
export const fileName = (name: string) =>
  name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "-").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 100) || "Untitled";

export async function writeOut(name: string, data: string | Blob): Promise<string> {
  if (desktop) return desktop.write(name, typeof data === "string" ? data : new Uint8Array(await data.arrayBuffer()));
  const link = el("a", { href: URL.createObjectURL(new Blob([data])), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  return name;
}

/** Saves, asking before another document of that name is replaced. */
export async function saveDocument(doc: CadDocument, savedAs: string | null): Promise<{ name: string; path: string } | null> {
  const name = fileName(doc.name) + SUFFIX;
  if (desktop && name !== savedAs) {
    const taken = (await desktop.list()).some((n) => n.toLowerCase() === name.toLowerCase());
    if (taken && !await confirmed("Replace document?", `There is already a document called ${doc.name}.`, "Replace")) return null;
  }
  return { name, path: await writeOut(name, serialize(doc)) };
}

export async function openDocument(): Promise<{ doc: CadDocument; name: string | null } | null> {
  const names = (await desktop?.list()) ?? [];
  const picked = await ask<{ text: string; name: string | null }>("Open", (done) => {
    const list = el("div", { class: "files" });
    for (const name of names) {
      const button = el("button", { textContent: name.slice(0, -SUFFIX.length) });
      button.addEventListener("click", async () => done({ text: await desktop!.read(name), name }));
      list.append(button);
    }
    if (!names.length) list.append(el("p", { class: "hint", textContent: "No saved documents yet." }));
    const browse = el("input", { type: "file", accept: ".json,application/json" });
    browse.addEventListener("change", async () => {
      const file = browse.files?.[0];
      if (file) done({ text: await file.text(), name: null });
    });
    return [list, el("label", { class: "browse" }, "From another folder", browse)];
  });
  if (!picked) return null;
  const doc = deserialize(picked.text);
  // The file's name counts: it may have been renamed or copied.
  if (picked.name) doc.name = picked.name.slice(0, -SUFFIX.length);
  return { doc, name: picked.name };
}
