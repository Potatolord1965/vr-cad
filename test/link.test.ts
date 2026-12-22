import { createSocket } from "node:dgram";
import { once } from "node:events";
import { connect, type Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LinkServer, proof } from "../desktop/server";
import { emptyMesh } from "../src/kernel/mesh";
import { DISCOVERY_QUERY, packJson, packMesh, ProtocolError, Reader, VERSION, type Message } from "../src/link/protocol";

let server: LinkServer;
let events: string[];
const open: Socket[] = [];

beforeEach(async () => {
  events = [];
  server = new LinkServer({
    status: () => {},
    connected: () => events.push("connected"),
    disconnected: () => events.push("disconnected"),
    message: (m) => events.push(m.t),
    frameShown: (seq) => events.push(`shown ${seq}`),
  });
  // Any free port: 0 is not "the usual one" here.
  await server.start(0, 0);
});

afterEach(() => {
  open.splice(0).forEach((s) => s.destroy());
  server.stop();
});

/** A headset that remembers what it gets. */
function headset() {
  const socket = connect(server.port, "127.0.0.1");
  open.push(socket);
  const reader = new Reader(1e6);
  const got: Message[] = [];
  const closed = once(socket, "close");
  socket.on("error", () => {});
  socket.on("data", (data) => {
    for (const m of reader.feed(data as Buffer)) got.push(JSON.parse(new TextDecoder().decode(m.payload)));
  });
  const next = async (t: string) => {
    await expect.poll(() => got.some((m) => m.t === t)).toBe(true);
    return got.splice(got.findIndex((m) => m.t === t), 1)[0];
  };
  const pair = async (code = server.code, version = VERSION) => {
    const { nonce } = await next("hello");
    socket.write(packJson({ t: "auth", version, proof: proof(code, String(nonce)) }));
  };
  return { socket, next, pair, closed };
}

describe("headset link", () => {
  it("pairs with the right code and passes messages on", async () => {
    const h = headset();
    await h.pair();
    await h.next("welcome");
    h.socket.write(Buffer.concat([packJson({ t: "ack", seq: 7 }), packJson({ t: "command", name: "undo" })]));
    await expect.poll(() => events).toEqual(["connected", "shown 7", "command"]);
    server.send({ t: "state" });
    await h.next("state");
    h.socket.destroy();
    await expect.poll(() => events.at(-1)).toBe("disconnected");
  });

  it("refuses wrong codes and makes a new code after five", async () => {
    const first = server.code = "111111";
    for (let i = 0; i < 5; i++) {
      const h = headset();
      await h.pair("222222");
      expect((await h.next("refused")).reason).toBe("code");
      await h.closed;
    }
    expect(server.code).not.toBe(first);
    expect(events).toEqual([]);
  });

  it("refuses other versions", async () => {
    const old = headset();
    await old.pair(server.code, VERSION - 1);
    expect((await old.next("refused")).reason).toBe("version");
    await old.closed;
  });

  it("lets a headset that lost its connection come back", async () => {
    const lost = headset();
    await lost.pair();
    await lost.next("welcome");
    const stranger = headset();
    await stranger.pair("nope");
    await stranger.closed;
    expect(events).toEqual(["connected"]);
    const back = headset();
    await back.pair();
    await back.next("welcome");
    await lost.closed;
    expect(events).toEqual(["connected", "disconnected", "connected"]);
    expect(server.connected).toBe(true);
  });

  it("keeps few strangers waiting", async () => {
    for (let i = 0; i < 4; i++) await headset().next("hello");
    expect((await headset().next("refused")).reason).toBe("busy");
  });

  it("hangs up on commands before pairing and on nonsense", async () => {
    const eager = headset();
    await eager.next("hello");
    eager.socket.write(packJson({ t: "command", name: "delete" }));
    await eager.closed;
    const huge = headset();
    await huge.next("hello");
    huge.socket.write(Buffer.from([255, 255, 255, 255, 1]));
    await huge.closed;
    expect(events).toEqual([]);
  });

  it("answers a headset that looks for laptops", async () => {
    const udp = createSocket("udp4");
    udp.send(DISCOVERY_QUERY, server.udpPort, "127.0.0.1");
    const [data] = await once(udp, "message");
    udp.close();
    expect(JSON.parse(String(data)).port).toBe(server.port);
  });
});

describe("wire format", () => {
  it("reads messages in any pieces", () => {
    const bytes = Buffer.concat([packJson({ t: "a" }), packJson({ t: "b" })]);
    const reader = new Reader();
    const got = [...bytes].flatMap((b) => reader.feed(Uint8Array.of(b)));
    expect(got).toHaveLength(2);
    expect(() => new Reader(10).feed(Uint8Array.of(11, 0, 0, 0))).toThrow(ProtocolError);
  });

  it("turns triangles around and keeps arrays aligned", () => {
    const ref = { kind: "PLANE", at: [0, 0, 0], dir: [0, 0, 1] } as const;
    const piece = { start: 0, count: 3, ref: ref as never, borders: [0] };
    const packed = packMesh("Pärt", [1, 1, 1, 1], {
      ...emptyMesh(), positions: new Float32Array(9), normals: new Float32Array(9),
      indices: Uint32Array.of(0, 1, 2), faces: [piece], edges: [{ ...piece, count: 2 }], edgePoints: new Float32Array(6),
    });
    const [{ kind, payload }] = new Reader(1e6).feed(packed);
    const view = new DataView(payload.buffer, payload.byteOffset);
    const size = view.getUint32(0, true);
    expect([kind, size % 4]).toEqual([3, 0]);
    expect(JSON.parse(new TextDecoder().decode(payload.slice(4, 4 + size)))).toMatchObject({
      id: "body", label: "Pärt", points: 3, triangles: 1, lines: 2, faces: [1], edges: [2], borders: [[0]],
    });
    const triangles = 4 + size + 72;
    expect([0, 4, 8].map((i) => view.getInt32(triangles + i, true))).toEqual([2, 1, 0]);
    expect(payload.length).toBe(triangles + 12 + 24);
  });
});
