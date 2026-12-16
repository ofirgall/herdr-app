import "fake-indexeddb/auto";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocketNode from "ws";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The SSH library picks its WebCrypto algorithms (what a browser uses) only when `self` exists.
// Node has none, so define it before the library loads: the tests then exercise the browser path.
vi.hoisted(() => {
  (globalThis as { self?: unknown }).self = globalThis;
});
import type { MachineConfig } from "../../src/transport";
import { loadOrCreateDeviceKey } from "../../src/ssh/keys";
import type { DeviceKey } from "../../src/ssh/keys";
import {
  HC_CONNECT_COMMAND,
  HostKeyChangedError,
  HostKeyRejectedError,
  KeyNotAuthorizedError,
  RelayError,
  openHerdrTransport,
} from "../../src/ssh/ssh";
import { startEnv } from "./helpers";
import type { TestEnv } from "./helpers";

let env: TestEnv;
let key: DeviceKey;
const dec = new TextDecoder();

const machine = (over: Partial<MachineConfig> = {}): MachineConfig => ({
  id: "m1",
  name: "test",
  host: "127.0.0.1",
  user: "me",
  port: env.sshPort,
  relayUrl: env.relayUrl,
  relayToken: "tok",
  ...over,
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  env = await startEnv();
  key = await loadOrCreateDeviceKey("test");
  env.authorized.push(key.publicKeyLine);
});
afterAll(() => env.close());

describe("openHerdrTransport", () => {
  it("runs on the browser (WebCrypto) algorithms", async () => {
    const { SshAlgorithms } = await import("@microsoft/dev-tunnels-ssh");
    expect(SshAlgorithms.encryption.aes256Gcm?.constructor.name).toBe("WebEncryption");
  });

  it("runs a command: stdin echoes to stdout, stderr is separate, onClose fires once", async () => {
    const hostKeyCalls: string[] = [];
    const { transport, hostKeyFingerprint } = await openHerdrTransport(machine(), key, {
      onHostKey: async (fp) => (hostKeyCalls.push(fp), true),
    });
    let out = "";
    let err = "";
    const closes: string[] = [];
    transport.onData((b) => (out += dec.decode(b)));
    transport.onStderr((b) => (err += dec.decode(b)));
    transport.onClose((r) => closes.push(r));
    transport.write(new TextEncoder().encode("hello\n"));
    for (let i = 0; i < 100 && !(out.includes("hello") && err); i++) await sleep(20);
    expect(out).toBe("hello\n");
    expect(err).toBe("err");
    expect(hostKeyCalls).toEqual([env.hostFingerprint]);
    expect(hostKeyFingerprint).toBe(env.hostFingerprint);
    expect(env.commands.at(-1)).toBe(HC_CONNECT_COMMAND);
    transport.close();
    transport.close();
    await sleep(200);
    expect(closes).toEqual(["closed"]);
  });

  it("pinned fingerprint that matches skips onHostKey", async () => {
    let called = false;
    const c = await openHerdrTransport(machine({ hostKeyFingerprint: env.hostFingerprint }), key, {
      onHostKey: async () => ((called = true), true),
    });
    expect(called).toBe(false);
    expect(c.hostKeyFingerprint).toBe(env.hostFingerprint);
    c.transport.close();
  });

  it("pinned mismatch rejects with HostKeyChangedError and never asks", async () => {
    let called = false;
    const bad = "SHA256:" + "A".repeat(43);
    const p = openHerdrTransport(machine({ hostKeyFingerprint: bad }), key, { onHostKey: async () => ((called = true), true) });
    const e = await p.catch((x) => x);
    expect(e).toBeInstanceOf(HostKeyChangedError);
    expect(e.expected).toBe(bad);
    expect(e.actual).toBe(env.hostFingerprint);
    expect(called).toBe(false);
  });

  describe("a pinned set from the paired computer", () => {
    const other = "SHA256:" + "B".repeat(43);
    const rsa = "SHA256:" + "C".repeat(43);

    it("connects without asking when any fingerprint in the set matches", async () => {
      let called = false;
      const c = await openHerdrTransport(machine({ hostKeyFingerprints: [rsa, env.hostFingerprint] }), key, {
        onHostKey: async () => ((called = true), true),
      });
      expect(called).toBe(false);
      expect(c.hostKeyFingerprint).toBe(env.hostFingerprint);
      c.transport.close();
    });

    it("refuses a key outside a non-empty set as changed, naming the whole set, and never asks", async () => {
      let called = false;
      const e = await openHerdrTransport(machine({ hostKeyFingerprints: [other, rsa] }), key, {
        onHostKey: async () => ((called = true), true),
      }).catch((x) => x);
      expect(e).toBeInstanceOf(HostKeyChangedError);
      expect(e.expected).toBe(`${other}, ${rsa}`);
      expect(e.actual).toBe(env.hostFingerprint);
      expect(called).toBe(false);
    });

    it("an empty set asks Trust or Cancel as a hand-added machine does", async () => {
      const seen: string[] = [];
      const c = await openHerdrTransport(machine({ hostKeyFingerprints: [] }), key, {
        onHostKey: async (fp) => (seen.push(fp), true),
      });
      expect(seen).toEqual([env.hostFingerprint]);
      c.transport.close();
    });

    it("the single fingerprint trusted here counts as part of the set", async () => {
      let called = false;
      const c = await openHerdrTransport(machine({ hostKeyFingerprints: [other], hostKeyFingerprint: env.hostFingerprint }), key, {
        onHostKey: async () => ((called = true), true),
      });
      expect(called).toBe(false);
      c.transport.close();
    });
  });

  it("declining the first-seen host key rejects with HostKeyRejectedError", async () => {
    const e = await openHerdrTransport(machine(), key, { onHostKey: async () => false }).catch((x) => x);
    expect(e).toBeInstanceOf(HostKeyRejectedError);
    expect(e.fingerprint).toBe(env.hostFingerprint);
  });

  it("an unknown client key rejects with KeyNotAuthorizedError", async () => {
    const other = await newKey();
    const e = await openHerdrTransport(machine(), other, { onHostKey: async () => true }).catch((x) => x);
    expect(e).toBeInstanceOf(KeyNotAuthorizedError);
  });

  it("a command that fails: stderr text arrives and onClose fires with the status", async () => {
    const prev = env.onExec;
    env.onExec = (_c, s) => {
      s.stderr.write("sh: hc: not found\n");
      s.exit(127);
      s.end();
    };
    try {
      const { transport } = await openHerdrTransport(machine(), key, { onHostKey: async () => true });
      let err = "";
      const closes: string[] = [];
      transport.onStderr((b) => (err += dec.decode(b)));
      transport.onClose((r) => closes.push(r));
      for (let i = 0; i < 100 && !closes.length; i++) await sleep(20);
      await sleep(100);
      expect(err).toBe("sh: hc: not found\n");
      expect(closes).toEqual(["exited with status 127"]);
    } finally {
      env.onExec = prev;
    }
  });

  it("works with the ws package as WebSocketImpl too", async () => {
    const { transport } = await openHerdrTransport(machine(), key, {
      onHostKey: async () => true,
      WebSocketImpl: WebSocketNode as unknown as typeof WebSocket,
    });
    transport.close();
  });

  it("a relay that refuses at upgrade gives a readable RelayError", async () => {
    const http = await import("node:http");
    const srv = http.createServer().on("upgrade", (_req, sock) => {
      sock.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as import("node:net").AddressInfo).port;
    try {
      const e = await openHerdrTransport(machine({ relayUrl: `ws://127.0.0.1:${port}` }), key, {
        onHostKey: async () => true,
        WebSocketImpl: WebSocketNode as unknown as typeof WebSocket,
      }).catch((x) => x);
      expect(e).toBeInstanceOf(RelayError);
      expect(e.message).toMatch(/refused/);
    } finally {
      srv.close();
    }
  });

  it("a relay that closes with a reason after opening surfaces that reason", async () => {
    const { WebSocketServer } = await import("ws");
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0, handleProtocols: () => "herdr-relay" });
    await new Promise<void>((r) => wss.on("listening", r));
    wss.on("connection", (ws) => ws.close(1011, "unreachable"));
    const port = (wss.address() as import("node:net").AddressInfo).port;
    try {
      const e = await openHerdrTransport(machine({ relayUrl: `ws://127.0.0.1:${port}` }), key, { onHostKey: async () => true }).catch((x) => x);
      expect(e).toBeInstanceOf(RelayError);
      expect(e.message).toBe("relay: unreachable");
    } finally {
      wss.close();
    }
  });
});

async function newKey(): Promise<DeviceKey> {
  const { Buffer } = await import("node:buffer");
  const { ed25519PublicBlob } = await import("../../src/ssh/ed25519");
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const blob = new Uint8Array(ed25519PublicBlob(raw));
  return { publicKeyLine: `ssh-ed25519 ${Buffer.from(blob).toString("base64")} x`, fingerprint: "", comment: "x", createdAt: "", publicKeyRaw: raw, publicKeyBlob: blob, cryptoKeyPair: pair };
}

describe("HC_CONNECT_COMMAND quoting, in a real local sh", () => {
  const run = (home: string, path: string) =>
    spawnSync("/bin/sh", ["-c", HC_CONNECT_COMMAND], {
      env: { HOME: home, PATH: path, SHELL: "/bin/sh" },
      encoding: "utf8",
    });
  const fake = (dir: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "hc"), '#!/bin/sh\necho "fake-hc $@"\n');
    chmodSync(join(dir, "hc"), 0o755);
  };

  it("uses hc from the login shell's PATH (set in ~/.profile)", () => {
    const home = mkdtempSync(join(tmpdir(), "herdr-home-"));
    fake(join(home, "elsewhere"));
    writeFileSync(join(home, ".profile"), `PATH="${join(home, "elsewhere")}:$PATH"; export PATH\n`);
    const r = run(home, "/usr/bin:/bin");
    expect(r.stdout.trim()).toBe("fake-hc connect");
    expect(r.status).toBe(0);
  });

  it("falls back to ~/.local/bin/hc when the login PATH lacks it", () => {
    const home = mkdtempSync(join(tmpdir(), "herdr-home-"));
    fake(join(home, ".local/bin"));
    const r = run(home, "/usr/bin:/bin");
    expect(r.stdout.trim()).toBe("fake-hc connect");
    expect(r.status).toBe(0);
  });

  it("with no hc anywhere: exit 127 and the shell's complaint on stderr", () => {
    const home = mkdtempSync(join(tmpdir(), "herdr-home-"));
    const r = run(home, "/usr/bin:/bin");
    expect(r.status).toBe(127);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/hc/);
  });

  it("passes the real exit status through when hc itself fails", () => {
    const home = mkdtempSync(join(tmpdir(), "herdr-home-"));
    mkdirSync(join(home, ".local/bin"), { recursive: true });
    writeFileSync(join(home, ".local/bin/hc"), "#!/bin/sh\necho oops >&2\nexit 3\n");
    chmodSync(join(home, ".local/bin/hc"), 0o755);
    const r = run(home, "/usr/bin:/bin");
    expect(r.status).toBe(3);
    expect(r.stderr).toContain("oops");
  });
});
