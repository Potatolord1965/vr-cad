// The real headset app against the real laptop app. Set GODOT to run it, after
// `npm run build`. Needs a display, such as xvfb-run gives.
import { spawn } from "node:child_process";
import { expect, it } from "vitest";
import { startLaptop } from "./laptop";

const { GODOT } = process.env;

it.skipIf(!GODOT)("works together with the headset app", async () => {
  const { port } = await startLaptop();
  let output = "";
  const headset = spawn(GODOT!, [
    "--path", "quest", "--xr-mode", "off", "--audio-driver", "Dummy", "--script", "tests/e2e.gd",
  ], { env: { ...process.env, VRCAD_TCP: String(port) } });
  headset.stdout.on("data", (d) => { output += d; });
  headset.stderr.on("data", (d) => { output += d; });
  const code = await new Promise((resolve) => headset.on("exit", resolve));
  console.log(output);
  expect(code).toBe(0);
  expect(output).toContain("app test: ok");
  expect(output).not.toContain("SCRIPT ERROR");
}, 200_000);
