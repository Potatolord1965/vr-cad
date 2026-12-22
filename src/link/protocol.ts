// Wire format shared with the headset app (quest/scripts/protocol.gd).
// See docs/protocol.md. Used by the window and by Electron's main process.
import type { MeshData } from "../kernel/mesh";

export const VERSION = 1;
export const TCP_PORT = 47810;
export const UDP_PORT = 47811;
export const DISCOVERY_QUERY = "VRCAD?1";

export const JSON_MESSAGE = 1;
export const FRAME = 2;
export const MESH = 3;

/** The headset only ever sends small JSON messages. */
export const MAX_INBOUND = 64 * 1024;

/** The only object there is for now: the body the feature tree makes. */
export const BODY = "body";

export type Message = { t: string } & Record<string, unknown>;

export function pack(kind: number, ...parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(5 + size);
  const view = new DataView(out.buffer);
  view.setUint32(0, size + 1, true);
  out[4] = kind;
  let at = 5;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

export const packJson = (message: Message) => pack(JSON_MESSAGE, new TextEncoder().encode(JSON.stringify(message)));

export function packFrame(seq: number, width: number, height: number, jpeg: Uint8Array): Uint8Array {
  const head = new DataView(new ArrayBuffer(8));
  head.setUint32(0, seq, true);
  head.setUint16(4, width, true);
  head.setUint16(6, height, true);
  return pack(FRAME, new Uint8Array(head.buffer), jpeg);
}

const bytes = (a: Float32Array | Int32Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

export function packMesh(label: string, color: [number, number, number, number], mesh: MeshData): Uint8Array {
  // OCCT winds triangles counter-clockwise, Godot clockwise.
  const triangles = new Int32Array(mesh.indices.length);
  for (let i = 0; i < triangles.length; i += 3) {
    triangles[i] = mesh.indices[i + 2];
    triangles[i + 1] = mesh.indices[i + 1];
    triangles[i + 2] = mesh.indices[i];
  }
  const header = {
    id: BODY,
    label,
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    color,
    points: mesh.positions.length / 3,
    triangles: triangles.length / 3,
    lines: mesh.edgePoints.length / 3,
    faces: mesh.faces.map((f) => f.count / 3),
    edges: mesh.edges.map((e) => e.count),
    borders: mesh.faces.map((f) => f.borders ?? []),
  };
  let text = JSON.stringify(header);
  const encoder = new TextEncoder();
  text += " ".repeat((4 - (encoder.encode(text).length % 4)) % 4);
  const head = encoder.encode(text);
  const size = new DataView(new ArrayBuffer(4));
  size.setUint32(0, head.length, true);
  return pack(
    MESH, new Uint8Array(size.buffer), head,
    bytes(mesh.positions), bytes(mesh.normals), bytes(triangles), bytes(mesh.edgePoints),
  );
}

export class ProtocolError extends Error {}

/** Splits a byte stream into messages. */
export class Reader {
  private buffer = new Uint8Array();

  constructor(private limit = MAX_INBOUND) {}

  feed(data: Uint8Array): { kind: number; payload: Uint8Array }[] {
    const joined = new Uint8Array(this.buffer.length + data.length);
    joined.set(this.buffer);
    joined.set(data, this.buffer.length);
    const view = new DataView(joined.buffer);
    const messages = [];
    let at = 0;
    while (joined.length - at >= 4) {
      const length = view.getUint32(at, true);
      if (length < 1 || length > this.limit) throw new ProtocolError(`Bad message length ${length}`);
      if (joined.length - at < 4 + length) break;
      messages.push({ kind: joined[at + 4], payload: joined.slice(at + 5, at + 4 + length) });
      at += 4 + length;
    }
    this.buffer = joined.slice(at);
    return messages;
  }
}

export function decodeJson(payload: Uint8Array): Message {
  let message: unknown;
  try {
    message = JSON.parse(new TextDecoder().decode(payload));
  } catch {
    throw new ProtocolError("Bad JSON");
  }
  if (!message || typeof message !== "object" || typeof (message as Message).t !== "string") {
    throw new ProtocolError("The message has no type");
  }
  return message as Message;
}
