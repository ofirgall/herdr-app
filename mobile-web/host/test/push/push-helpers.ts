import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { EventLines, type TerminalRecord } from "../../../app/src/core";
import type { CoreEvent } from "../../src/core-link.ts";

const b64u = (b: Buffer) => b.toString("base64url");

/** A browser's subscription: a P-256 key pair and a 16-byte auth secret, with RFC 8291 decryption. */
export class FakeBrowser {
  private ecdh = createECDH("prime256v1");
  readonly auth = randomBytes(16);
  constructor() { this.ecdh.generateKeys(); }
  keys() { return { p256dh: b64u(this.ecdh.getPublicKey()), auth: b64u(this.auth) }; }

  /** Decrypts an aes128gcm Web Push body (RFC 8188 + 8291). */
  decrypt(body: Buffer): string {
    const salt = body.subarray(0, 16);
    const idlen = body[20]!;
    const asPub = body.subarray(21, 21 + idlen);
    const cipher = body.subarray(21 + idlen);
    const uaPub = this.ecdh.getPublicKey();
    const secret = this.ecdh.computeSecret(asPub);
    const prk = Buffer.from(hkdfSync("sha256", secret, this.auth, Buffer.concat([Buffer.from("WebPush: info\0"), uaPub, asPub]), 32));
    const cek = Buffer.from(hkdfSync("sha256", prk, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
    const nonce = Buffer.from(hkdfSync("sha256", prk, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    const d = createDecipheriv("aes-128-gcm", cek, nonce);
    d.setAuthTag(cipher.subarray(cipher.length - 16));
    const plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()]);
    let end = plain.length;
    while (end > 0 && plain[end - 1] === 0) end--;
    if (plain[end - 1] !== 2) throw new Error("bad padding delimiter");
    return plain.subarray(0, end - 1).toString("utf8");
  }
}

export interface Received { path: string; headers: IncomingHttpHeaders; body: Buffer }

/** A local stand-in for a push service. `answer(path)` picks the status per endpoint path. */
export class FakePushService {
  readonly received: Received[] = [];
  answer: (path: string) => number = () => 201;
  private server: Server;
  port = 0;

  constructor() {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        this.received.push({ path: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks) });
        res.writeHead(this.answer(req.url ?? ""));
        res.end();
      });
    });
  }
  async start(): Promise<this> {
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.port = (this.server.address() as any).port;
    return this;
  }
  stop(): Promise<void> { return new Promise((r) => this.server.close(() => r())); }
  endpoint(name: string): string { return `http://127.0.0.1:${this.port}/push/${name}`; }
}

/** A scripted stand-in for CoreLink: the terminals as EventLines, changes applied by hand. */
export class ScriptedCore {
  lines: EventLines | null = null;
  hello = { core: { name: "mac" } };
  doc: unknown = { spaces: [] };
  private listeners = new Set<(e: CoreEvent) => void>();
  constructor(terminals: TerminalRecord[] = []) { this.snapshot(terminals); }

  onEvents(l: (e: CoreEvent) => void) { this.listeners.add(l); return () => this.listeners.delete(l); }
  async call(method: string): Promise<any> {
    if (method === "doc.get") return { value: this.doc, version: 1 };
    throw new Error(`unexpected ${method}`);
  }
  private emit(e: CoreEvent) { for (const l of [...this.listeners]) l(e); }

  /** A reconnect: a new EventLines and a snapshot event. */
  snapshot(terminals: TerminalRecord[]) {
    this.lines = new EventLines({ seq: 1, terminals });
    this.emit({ type: "snapshot", lines: this.lines });
  }
  private change(p: any) {
    this.lines!.apply(p);
    this.emit({ type: "changes", lines: this.lines!, pushed: { docs: false, docNames: [], docsUnnamed: false, terminals: true } });
  }
  status(address: string, state: string, more: Record<string, unknown> = {}) {
    this.change({ type: "status", terminal: address, data: { status: { state, app: "claude", ...more } } });
  }
  turn(address: string, turn: number) { this.change({ type: "turn", terminal: address, data: { turn } }); }
  labels(address: string, labels: Record<string, string>) { this.change({ type: "labels", terminal: address, data: { labels } }); }
  remove(address: string) { this.change({ type: "removed", terminal: address, data: {} }); }
}

export function agentRecord(address: string, state: string, o: Partial<TerminalRecord> = {}): TerminalRecord {
  return { address, state: "live", title: "", labels: {}, status: { state, app: "claude" }, turn: 0, cwd: "/home/me/proj", ...o };
}
