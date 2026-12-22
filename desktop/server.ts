// Serves one headset. Knows nothing about Electron, so tests can run it in Node.
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { createSocket, type Socket as UdpSocket } from "node:dgram";
import { createServer, type Server, type Socket } from "node:net";
import { hostname, networkInterfaces } from "node:os";
import {
  decodeJson, DISCOVERY_QUERY, JSON_MESSAGE, packFrame, packJson, ProtocolError, Reader,
  TCP_PORT, UDP_PORT, VERSION, type Message,
} from "../src/link/protocol";

const HANDSHAKE_MS = 10_000;
const MAX_FAILURES = 5;
/** Connections that may be waiting to pair at once. */
const MAX_GUESTS = 4;

export interface LinkEvents {
  status(): void;
  connected(): void;
  disconnected(): void;
  message(message: Message): void;
  /** The headset has shown a picture and can take the next one. */
  frameShown(seq: number): void;
}

export const newCode = () => String(randomInt(1_000_000)).padStart(6, "0");

export const proof = (code: string, nonce: string) => createHmac("sha256", code).update(nonce).digest("hex");

function proofMatches(code: string, nonce: string, answer: unknown): boolean {
  if (typeof answer !== "string") return false;
  const [a, b] = [Buffer.from(proof(code, nonce)), Buffer.from(answer)];
  return a.length === b.length && timingSafeEqual(a, b);
}

export class LinkServer {
  code = newCode();
  private tcp: Server | null = null;
  private udp: UdpSocket | null = null;
  /** The paired headset. */
  private socket: Socket | null = null;
  private guests = new Set<Socket>();
  private failures = 0;

  constructor(private events: LinkEvents) {}

  get on() { return this.tcp !== null; }

  get connected() { return this.socket !== null; }

  get port(): number {
    const address = this.tcp?.address();
    return address && typeof address === "object" ? address.port : 0;
  }

  get udpPort(): number { return this.udp?.address().port ?? 0; }

  addresses(): string[] {
    return Object.values(networkInterfaces()).flatMap((list) => list ?? [])
      .filter((entry) => entry.family === "IPv4" && !entry.internal).map((entry) => entry.address);
  }

  async start(tcpPort = TCP_PORT, udpPort = UDP_PORT): Promise<void> {
    if (this.tcp) return;
    const tcp = createServer((socket) => this.accept(socket));
    await new Promise<void>((resolve, reject) => {
      tcp.once("error", reject);
      tcp.listen(tcpPort, "0.0.0.0", () => { tcp.off("error", reject); resolve(); });
    });
    this.tcp = tcp;
    const udp = createSocket("udp4");
    udp.on("message", (data, from) => {
      if (data.toString() !== DISCOVERY_QUERY) return;
      udp.send(JSON.stringify({ name: hostname(), port: this.port }), from.port, from.address);
    });
    // Without discovery the address can still be typed on the headset.
    await new Promise<void>((resolve) => {
      udp.once("error", () => { udp.close(); resolve(); });
      udp.bind(udpPort, "0.0.0.0", () => { this.udp = udp; resolve(); });
    });
    this.events.status();
  }

  stop(): void {
    this.drop();
    this.guests.forEach((socket) => socket.destroy());
    this.tcp?.close();
    this.udp?.close();
    this.tcp = this.udp = null;
    this.events.status();
  }

  send(message: Message): void {
    this.socket?.write(packJson(message));
  }

  sendPacked(data: Uint8Array): void {
    this.socket?.write(data);
  }

  sendFrame(seq: number, width: number, height: number, jpeg: Uint8Array): void {
    this.sendPacked(packFrame(seq, width, height, jpeg));
  }

  private accept(socket: Socket): void {
    socket.on("error", () => {}); // "close" follows and does the work
    if (this.guests.size >= MAX_GUESTS) {
      socket.end(packJson({ t: "refused", reason: "busy" }));
      return;
    }
    this.guests.add(socket);
    socket.setNoDelay(true);
    const nonce = randomBytes(16).toString("hex");
    const reader = new Reader();
    const timer = setTimeout(() => socket.destroy(), HANDSHAKE_MS);
    socket.on("close", () => {
      clearTimeout(timer);
      this.guests.delete(socket);
      if (this.socket === socket) this.drop();
    });
    socket.on("data", (data: Buffer) => {
      try {
        for (const { kind, payload } of reader.feed(data)) {
          if (kind !== JSON_MESSAGE) throw new ProtocolError("Unexpected kind of message");
          const message = decodeJson(payload);
          if (this.guests.has(socket)) {
            this.authenticate(message, nonce, socket);
            clearTimeout(timer);
          } else if (this.socket !== socket) return; // refused or replaced
          else if (message.t === "ack") this.events.frameShown(Number(message.seq));
          else this.events.message(message);
        }
      } catch (error) {
        if (!(error instanceof ProtocolError)) throw error;
        console.warn(`Headset link: ${error.message}, disconnecting`);
        socket.destroy();
      }
    });
    socket.write(packJson({ t: "hello", version: VERSION, nonce }));
  }

  private authenticate(message: Message, nonce: string, socket: Socket): void {
    if (message.t !== "auth") throw new ProtocolError("Not paired");
    this.guests.delete(socket);
    const refuse = (reason: string) => { socket.end(packJson({ t: "refused", reason })); };
    if (message.version !== VERSION) return refuse("version");
    if (!proofMatches(this.code, nonce, message.proof)) {
      if (++this.failures >= MAX_FAILURES) { // stop guessing
        this.failures = 0;
        this.code = newCode();
        this.events.status();
      }
      return refuse("code");
    }
    this.failures = 0;
    // A headset that lost its Wi-Fi comes back while the old connection still
    // looks alive, so the newest one wins.
    this.drop();
    this.socket = socket;
    this.send({ t: "welcome", name: hostname() });
    this.events.connected();
    this.events.status();
  }

  private drop(): void {
    const socket = this.socket;
    if (!socket) return;
    this.socket = null;
    socket.destroy();
    this.events.disconnected();
    this.events.status();
  }
}
