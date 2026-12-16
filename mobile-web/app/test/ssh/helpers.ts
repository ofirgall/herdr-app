import { createHash } from "node:crypto";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { Server as SshServer, utils } from "ssh2";
import type { ServerChannel } from "ssh2";
import { WebSocketServer } from "ws";

/** A throwaway SSH server (ssh2) on 127.0.0.1 plus a tiny ws->tcp bridge standing in for the relay. */
export interface TestEnv {
  relayUrl: string;
  sshPort: number;
  /** SHA256:… of the server's host key, as ssh-keygen prints it. */
  hostFingerprint: string;
  /** Public key lines the server accepts. */
  authorized: string[];
  /** Commands the exec handler saw. */
  commands: string[];
  /** Replace what an exec does. Default: echo stdin to stdout, write "err" to stderr. */
  onExec: (cmd: string, stream: ServerChannel) => void;
  close(): Promise<void>;
}

export function fingerprintOfBlob(blob: Buffer | Uint8Array): string {
  return "SHA256:" + createHash("sha256").update(blob).digest("base64").replace(/=+$/, "");
}

export async function startEnv(): Promise<TestEnv> {
  const host = utils.generateKeyPairSync("ed25519");
  const hostFingerprint = fingerprintOfBlob((utils.parseKey(host.public) as any).getPublicSSH());
  const env: TestEnv = {
    relayUrl: "",
    sshPort: 0,
    hostFingerprint,
    authorized: [],
    commands: [],
    onExec(_cmd, stream) {
      stream.stderr.write("err");
      stream.on("data", (d: Buffer) => stream.write(d));
      stream.on("end", () => {
        stream.exit(0);
        stream.end();
      });
    },
    close: async () => {},
  };
  const sshSockets = new Set<net.Socket>();
  const ssh = new SshServer({ hostKeys: [host.private] }, (client) => {
    client.on("authentication", (ctx) => {
      if (ctx.method !== "publickey") return ctx.reject(["publickey"]);
      const ok = env.authorized.some((line) => {
        const k = utils.parseKey(line) as any;
        return k.type === ctx.key.algo && Buffer.compare(k.getPublicSSH(), ctx.key.data) === 0;
      });
      if (!ok) return ctx.reject(["publickey"]);
      if (ctx.signature) {
        const k = utils.parseKey(env.authorized.find((l) => (utils.parseKey(l) as any).getPublicSSH().equals(ctx.key.data))!) as any;
        if (k.verify(ctx.blob, ctx.signature, ctx.hashAlgo) !== true) return ctx.reject(["publickey"]);
      }
      ctx.accept();
    });
    client.on("ready", () => {
      client.on("session", (accept) => {
        const session = accept();
        session.on("exec", (acceptExec, _rej, info) => {
          env.commands.push(info.command);
          env.onExec(info.command, acceptExec());
        });
      });
    });
    client.on("error", () => {});
  });
  await new Promise<void>((r) => ssh.listen(0, "127.0.0.1", r));
  env.sshPort = (ssh.address() as AddressInfo).port;

  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0, handleProtocols: (p) => (p.has("herdr-relay") ? "herdr-relay" : false) });
  await new Promise<void>((r) => wss.on("listening", r));
  wss.on("connection", (ws, req) => {
    const u = new URL(req.url!, "http://x");
    const tcp = net.connect(Number(u.searchParams.get("port")), u.searchParams.get("host")!);
    sshSockets.add(tcp);
    tcp.on("data", (d) => ws.send(d));
    tcp.on("close", () => ws.close());
    tcp.on("error", () => ws.close());
    ws.on("message", (d) => tcp.write(d as Buffer));
    ws.on("close", () => tcp.destroy());
  });
  env.relayUrl = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`;
  env.close = async () => {
    sshSockets.forEach((s) => s.destroy());
    wss.clients.forEach((c) => c.terminate());
    await new Promise<void>((r) => wss.close(() => r()));
    await new Promise<void>((r) => ssh.close(() => r()));
  };
  return env;
}
