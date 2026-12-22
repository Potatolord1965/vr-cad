import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";

let ready: Promise<void> | null = null;
export function initOC(): Promise<void> {
  ready ??= (async () => {
    const require = createRequire(import.meta.url);
    const wasmPath = require.resolve("replicad-opencascadejs/wasm");
    const oc = await (opencascade as any)({ wasmBinary: readFileSync(wasmPath) });
    setOC(oc);
  })();
  return ready;
}
