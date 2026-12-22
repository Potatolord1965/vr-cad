import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished } from "vitest";

export const CODE = "123456";

/** Starts the built laptop app, or the packaged one, waiting for a headset. */
export async function startLaptop(packaged?: string): Promise<{ port: number }> {
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const folder = mkdtempSync(join(tmpdir(), "vrcad-"));
  const program = packaged ?? (createRequire(import.meta.url)("electron") as unknown as string);
  const app = spawn(program, [
    ...(packaged ? [] : ["."]), `--user-data-dir=${join(folder, "profile")}`,
    ...(process.platform === "linux" ? ["--no-sandbox"] : []),
    // Test machines draw in software, except Macs, which have Metal.
    ...(process.platform === "darwin" ? [] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]),
  ], {
    env: {
      ...process.env, VRCAD_TCP: String(port), VRCAD_UDP: String(port + 1), VRCAD_CODE: CODE,
      VRCAD_FOLDER: join(folder, "documents"), VRCAD_LINK: "1",
    },
    stdio: "inherit",
  });
  onTestFinished(async () => {
    const gone = new Promise((resolve) => app.once("exit", resolve));
    if (app.exitCode === null && app.kill()) await gone;
    try { rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows may still hold a file */ }
  });
  await expect.poll(() => new Promise<boolean>((resolve) => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  }), { timeout: 60_000, interval: 300 }).toBe(true);
  return { port };
}
