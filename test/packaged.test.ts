// Starts a packaged app and asks it for its model and window, as a headset
// does. Set PACKAGED_APP to the program to run it.
import { connect } from "node:net";
import { expect, it } from "vitest";
import { proof } from "../desktop/server";
import { FRAME, JSON_MESSAGE, MESH, packJson, Reader, VERSION } from "../src/link/protocol";
import { CODE, startLaptop } from "./laptop";

const { PACKAGED_APP } = process.env;

it.skipIf(!PACKAGED_APP)("sends the model, window and toolbar", async () => {
  const { port } = await startLaptop(PACKAGED_APP);
  const socket = connect(port, "127.0.0.1");
  const reader = new Reader(64 * 1024 * 1024);
  const got = new Set<string>();
  socket.on("data", (data) => {
    for (const { kind, payload } of reader.feed(data as Buffer)) {
      if (kind === MESH) got.add("mesh");
      if (kind === FRAME && payload[8] === 0xff && payload[9] === 0xd8) got.add("picture");
      if (kind !== JSON_MESSAGE) continue;
      const message = JSON.parse(new TextDecoder().decode(payload));
      got.add(message.t);
      if (message.t === "hello") socket.write(packJson({ t: "auth", version: VERSION, proof: proof(CODE, message.nonce) }));
    }
  });
  await expect.poll(() => [...got], { timeout: 60_000 })
    .toEqual(expect.arrayContaining(["welcome", "toolbar", "mesh", "picture", "state", "scene_done"]));
  socket.destroy();
}, 150_000);
