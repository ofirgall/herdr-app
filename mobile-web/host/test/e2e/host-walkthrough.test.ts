/**
 * The host service end to end, in Node, all in process: the real Host with every module of
 * `src/modules/index.ts`, the app's real host API client and pairing store, the phone's real device
 * key and SSH layer (`openHerdrTransport`) going through the host's `/ssh` relay to an in-process
 * ssh2 server that runs a fake core, and a local fake push service that decrypts like a browser.
 * Faked: `tailscale`, `ssh` and `ssh-keygen` (one injected runner), the core, the push service.
 * The `it`s share one setup and run in order.
 */
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import WebSocketNode from "ws";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The app's SSH library picks its WebCrypto algorithms (what a browser uses) only when `self` exists.
vi.hoisted(() => {
  (globalThis as { self?: unknown }).self = globalThis;
});

// The app's dev dependencies (ssh2, fake-indexeddb) live in app/node_modules; the host has no copy.
const appRequire = createRequire(fileURLToPath(new URL("../../../app/package.json", import.meta.url)));
appRequire("fake-indexeddb/auto");
const { Server: SshServer, utils } = appRequire("ssh2") as { Server: any; utils: any };

import { CORE_MIN_VERSION, Core, MachineStore } from "../../../app/src/core";
import { DATA, FrameDecoder, encodeFrame } from "../../../app/src/core/frames";
import { FakeCore, agent, block } from "../../../app/src/demo/fake-core";
import { HostApi, HostApiError } from "../../../app/src/host/api";
import { HostLink, PairingStore, sameOriginRelay } from "../../../app/src/host/pairing";
import { loadOrCreateDeviceKey } from "../../../app/src/ssh/keys";
import { HC_CONNECT_COMMAND, RelayError, openHerdrTransport } from "../../../app/src/ssh/ssh";
import type { Transport } from "../../../app/src/transport";
import { controlCall } from "../../src/control.ts";
import { Host } from "../../src/host.ts";
import { thisMachineName } from "../../src/machine-name.ts";
import { modules } from "../../src/modules/index.ts";
import { DeviceStore } from "../../src/pairing/devices.ts";
import { keyIdentity } from "../../src/pairing/keys.ts";
import type { CommandRunner } from "../../src/runner.ts";
import { State } from "../../src/state.ts";
import { serveFile, setupServe, teardownServe } from "../../src/tailscale/serve.ts";
import { makeDist } from "../helpers.ts";
import { fakeSsh, keygenOut, sshCalls } from "../pairing/helpers.ts";
import { FakeBrowser, FakePushService } from "../push/push-helpers.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();
const DNS = "mac.tail1234.ts.net";
const GRACE_MS = 250;

// ------------------------------------------------------------------ fakes

/** A tiny tailscaled: a serve document, `serve --bg`/`off` change it. Every argv is recorded. */
function fakeTailscale() {
  const calls: string[][] = [];
  const doc: any = {};
  const run: CommandRunner = async (_cmd, args) => {
    calls.push(args);
    const [sub, ...rest] = args;
    if (rest[0] === "status") return { code: 0, stdout: sub === "serve" ? JSON.stringify(doc) : "{}", stderr: "" };
    const https = rest.find((a) => a.startsWith("--https="))!.slice(8);
    const key = `${DNS}:${https}`;
    if (rest.includes("off")) {
      delete doc.Web?.[key];
      delete doc.TCP?.[https];
      return { code: 0, stdout: "", stderr: "" };
    }
    doc.TCP = { ...doc.TCP, [https]: { HTTPS: true } };
    doc.Web = { ...doc.Web, [key]: { Handlers: { "/": { Proxy: rest[rest.length - 1] } } } };
    return { code: 0, stdout: "", stderr: "" };
  };
  return { run, calls, doc };
}

/** The core Herdr's own `hc connect` talks to answers `machine.list`; FakeCore does not, so answer it here. */
function withMachineList(inner: Transport, listing: unknown): Transport {
  const decoder = new FrameDecoder();
  const dataCbs: ((b: Uint8Array) => void)[] = [];
  inner.onData((b) => { for (const cb of dataCbs) cb(b); });
  let helloSeen = false;
  let pending = "";
  return {
    onStderr: (cb) => inner.onStderr(cb),
    onClose: (cb) => inner.onClose(cb),
    close: () => inner.close(),
    onData: (cb) => { dataCbs.push(cb); },
    write(bytes) {
      let rest = bytes;
      if (!helloSeen) {
        pending += dec.decode(bytes);
        const nl = pending.indexOf("\n");
        if (nl < 0) return void inner.write(bytes);
        helloSeen = true;
        inner.write(enc.encode(pending.slice(0, nl + 1)));
        rest = enc.encode(pending.slice(nl + 1));
      }
      for (const f of decoder.push(rest)) {
        const req = f.channel === 0 && f.kind === DATA ? (() => { try { return JSON.parse(dec.decode(f.payload)); } catch { return null; } })() : null;
        if (req?.method === "machine.list") {
          const reply = encodeFrame(0, DATA, enc.encode(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: listing }) + "\n"));
          setTimeout(() => { for (const cb of dataCbs) cb(reply); }, 0);
        } else inner.write(encodeFrame(f.channel, f.kind, f.payload));
      }
    },
  };
}

const fingerprintOf = (pub: string) => "SHA256:" + createHash("sha256").update(utils.parseKey(pub).getPublicSSH()).digest("base64").replace(/=+$/, "");

function newHostKey(): { private: string; public: string } {
  for (let i = 0; i < 20; i++) {
    const k = utils.generateKeyPairSync("ed25519");
    if (!(utils.parseKey(k.private) instanceof Error)) return k;
  }
  throw new Error("could not generate a host key");
}

/** An in-process sshd standing in for this computer's sshd: it authorizes the keys in `<home>/.ssh/authorized_keys` (read at each login) and runs the fake core for `hc connect`. */
async function startSshd(host: { private: string; public: string }, home: string, core: FakeCore) {
  const clients = new Set<any>();
  const server = new SshServer({ hostKeys: [host.private] }, (client: any) => {
    clients.add(client);
    client.on("close", () => clients.delete(client));
    client.on("error", () => {});
    client.on("authentication", (ctx: any) => {
      if (ctx.method !== "publickey") return ctx.reject(["publickey"]);
      const file = join(home, ".ssh", "authorized_keys");
      const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => l.trim()) : [];
      const line = lines.find((l) => { const k = utils.parseKey(l); return !(k instanceof Error) && Buffer.compare(k.getPublicSSH(), ctx.key.data) === 0; });
      if (!line) return ctx.reject(["publickey"]);
      if (ctx.signature && utils.parseKey(line).verify(ctx.blob, ctx.signature, ctx.hashAlgo) !== true) return ctx.reject(["publickey"]);
      ctx.accept();
    });
    client.on("ready", () => {
      client.on("session", (accept: any) => {
        accept().on("exec", (acceptExec: any, _reject: any, info: any) => {
          const stream = acceptExec();
          if (info.command !== HC_CONNECT_COMMAND) { stream.stderr.write("unexpected command"); stream.exit(127); stream.end(); return; }
          const t = core.connect();
          t.onData((b) => { if (stream.writable) stream.write(Buffer.from(b)); });
          t.onStderr((b) => stream.stderr.write(Buffer.from(b)));
          t.onClose(() => { stream.exit(0); stream.end(); });
          stream.on("data", (d: Buffer) => t.write(new Uint8Array(d)));
          stream.on("close", () => t.close());
          stream.on("end", () => t.close());
        });
      });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    port: (server.address() as AddressInfo).port,
    fingerprint: fingerprintOf(host.public),
    close: async () => { for (const c of clients) c.end(); await new Promise<void>((r) => server.close(() => r())); },
  };
}

// ------------------------------------------------------------------ the walkthrough

describe("host walkthrough: start, pair, connect through /ssh, push, revoke", () => {
  // Made here, not with helpers' tmpDir: that one deletes after each `it`, and these live for the whole file.
  const root = mkdtempSync(join(tmpdir(), "hw-"));
  const localHome = join(root, "l");
  const stateDir = join(root, "s"); // keep short: unix socket paths are limited
  const ts = fakeTailscale();
  const ssh = fakeSsh();
  const push = new FakePushService();
  const browser = new FakeBrowser();
  const phoneStore = new MachineStore(null);
  const pairingStore = new PairingStore(null);
  const logs: string[] = [];
  const pushWaiters: { n: number; resolve: () => void }[] = [];
  const pushed = (n: number) => new Promise<void>((resolve) => {
    if (push.received.length >= n) return resolve();
    pushWaiters.push({ n, resolve });
  });
  const decrypted = (i: number) => JSON.parse(browser.decrypt(push.received[i]!.body));
  const address = (i: number) => `t${i}`;

  const core = new FakeCore({
    version: CORE_MIN_VERSION,
    installed: ["claude"],
    terminals: [1, 2, 3].map((i) => agent(address(i), "claude-code", "/home/me/api", "working", { turn: 0, labels: { "herdr.seen": "0" }, title: `task ${i}` })),
    spaces: [{ id: "s-api", name: "api", folder: "/home/me/api", tabs: [{ id: "c1", name: "agents", root: { id: "r1", type: "row", children: [block("p1", "t1"), block("p2", "t2"), block("p3", "t3")] } }] }],
  });

  let host: Host;
  let base: string;
  let api: HostApi;
  let sshd: Awaited<ReturnType<typeof startSshd>>;
  let key: Awaited<ReturnType<typeof loadOrCreateDeviceKey>>;
  let token: string;
  let blob: string;
  const control = (cmd: string, args: unknown = {}, answers: string[] = []) => {
    const events: { name: string; data: any }[] = [];
    const prompts: string[] = [];
    const result = controlCall(host.control.socketPath, cmd, args, {
      onEvent: (name, data) => { events.push({ name, data }); },
      onAsk: async (p) => { prompts.push(p); return answers.shift() ?? "y"; },
    });
    return { events, prompts, result };
  };
  const authorizedBlobs = (home: string) => {
    const file = join(home, ".ssh", "authorized_keys");
    return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => keyIdentity(l)?.endsWith(` ${blob}`)).length : 0;
  };
  const noTrustPrompt = async () => { throw new Error("must not ask to trust a host key: it was pinned at pairing"); };
  const connect = () => openHerdrTransport(phoneStore.get(`host:${thisMachineName()}`)!, key, { onHostKey: noTrustPrompt, WebSocketImpl: WebSocketNode as unknown as typeof WebSocket, timeoutMs: 5000 });

  beforeAll(async () => {
    mkdirSync(localHome);
    key = await loadOrCreateDeviceKey("e2e-phone");
    blob = key.publicKeyLine.split(" ")[1]!;
    const hostKey = newHostKey();
    sshd = await startSshd(hostKey, localHome, core);
    await push.start();
    push.answer = () => {
      for (const w of pushWaiters.splice(0)) if (push.received.length >= w.n) w.resolve(); else pushWaiters.push(w);
      return 201;
    };

    // What herdr-core lists (machines behind this computer) and what ssh-keygen knows about this computer's sshd.
    const listing = { machines: [{ name: "box", id: "m-box", host: "127.0.0.1", target: "me@127.0.0.1:2222", via: false }] };
    ssh.known["127.0.0.1"] = keygenOut("127.0.0.1", [[sshd.fingerprint, "ED25519"]]);
    const runner: CommandRunner = (cmd, args, opts) => (cmd.endsWith("tailscale") || cmd.endsWith("Tailscale") ? ts.run(cmd, args, opts) : ssh.runner(cmd, args, opts));

    new State({ dir: stateDir }).file("settings.json", { default: () => ({}) }).save({ graceMs: GRACE_MS, awayMs: 0 });
    host = new Host({
      state: new State({ dir: stateDir }), dist: makeDist(), port: 0, log: (l) => logs.push(l),
      env: { HOME: localHome, PATH: process.env.PATH, HERDR_MOBILE_HC: "/nonexistent/hc" },
      runner, coreTransport: () => withMachineList(core.connect(), listing), modules,
    });
    await host.start();
    base = `http://127.0.0.1:${host.http.port}`;
    api = new HostApi((i, init) => fetch(i, init), base);
    expect(await host.core.whenConnected(5000)).toBe(true);
    // The real relay allows only 127.0.0.1:22 (tested in pairing/flow.test.ts); the test sshd listens elsewhere.
    host.http.setAllow(() => [`127.0.0.1:${sshd.port}`]);
  });

  afterAll(async () => {
    await host?.shutdown();
    await sshd?.close();
    await push.stop();
    rmSync(root, { recursive: true, force: true });
  });

  it("1. the host serves the app and /api/health, and publishes itself with tailscale serve (never funnel)", async () => {
    expect(await api.health()).toBe(true);
    const index = await fetch(base + "/");
    expect(index.status).toBe(200);
    expect(await index.text()).toContain("<title>app</title>");
    expect((await fetch(base + "/sw.js")).status).toBe(200);
    expect((await fetch(base + "/api/machines")).status).toBe(401); // device routes fail closed

    const served = await setupServe({ run: ts.run, state: host.state, bin: "tailscale", dnsName: DNS, port: host.http.port, out: () => {}, qr: () => {} });
    expect(served).toEqual({ url: `https://${DNS}` });
    host.setUrl(served!.url);
    expect(ts.calls.filter((a) => a[1] !== "status")).toEqual([["serve", "--bg", "--https=443", `http://127.0.0.1:${host.http.port}`]]);
    expect(ts.calls.some((a) => a[0] === "funnel" && a[1] !== "status")).toBe(false);
    expect(serveFile(host.state).load()).toMatchObject({ port: 443, path: "/" });
    expect(await host.statusObject()).toMatchObject({ url: `https://${DNS}`, devices: 0, push: false });
  });

  it("2. pair: the code and the phone's key reach the computer, y confirms, the phone gets a token and this computer, the key is added here once and no ssh runs", async () => {
    const run = control("pair", {}, ["y"]);
    const code = await new Promise<string>((resolve) => {
      const t = setInterval(() => { const w = run.events.find((e) => e.name === "waiting"); if (w) { clearInterval(t); resolve(w.data.code); } }, 5);
    });
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);

    const { id } = await api.pair({ code, publicKeyLine: key.publicKeyLine, deviceName: "e2e-phone" });
    let polled = await api.pollPair(id);
    while (polled.state === "waiting") { await new Promise((r) => setTimeout(r, 10)); polled = await api.pollPair(id); }
    const done = await run.result;
    expect(done).toMatchObject({ ok: true, device: { name: "e2e-phone", fingerprint: key.fingerprint } });
    expect(run.prompts).toHaveLength(1); // no per-machine questions
    expect(run.prompts[0]).toContain(key.fingerprint); // the person sees the same fingerprint the phone shows
    expect(run.prompts[0]).toMatch(/\[y\/N\] $/);

    if (polled.state !== "paired") throw new Error(`expected paired, got ${polled.state}`);
    token = polled.deviceToken;
    expect(token).toMatch(/\S{20,}/);
    expect(polled.machines.map((m) => m.name)).toEqual([thisMachineName()]);
    expect(polled.machines[0]).toMatchObject({ host: "127.0.0.1", port: 22, fingerprints: [sshd.fingerprint] });
    expect((await api.pollPair(id)).state).toBe("paired-collected"); // handed out once

    // The phone keeps what it got, as the app does. (Its sshd is not on port 22 here.)
    const link = new HostLink(api, pairingStore, phoneStore, () => sameOriginRelay({ protocol: "http:", host: `127.0.0.1:${host.http.port}` }));
    link.complete({ ...polled, machines: polled.machines.map((m) => ({ ...m, port: sshd.port })) });
    expect(phoneStore.get(`host:${thisMachineName()}`)).toMatchObject({ relayToken: token, source: "host", hostKeyFingerprints: [sshd.fingerprint], relayUrl: `ws://127.0.0.1:${host.http.port}` });

    expect(authorizedBlobs(localHome)).toBe(1); // this computer's authorized_keys (temp HOME), once
    expect(sshCalls(ssh)).toEqual([]);
    expect((await api.machines(token)).machines.map((m) => m.name)).toEqual([thisMachineName()]);
    expect((await host.statusObject()).devices).toBe(1);
  });

  it("3. the phone connects through /ssh with the device token; the host key is pinned, so nothing asks; it reads the core", async () => {
    const conn = await connect();
    expect(conn.hostKeyFingerprint).toBe(sshd.fingerprint);
    const c = await Core.connect(conn.transport, { helloTimeoutMs: 5000 });
    expect(c.hello.version).toBe(CORE_MIN_VERSION);
    const sub = await c.subscribe(() => {});
    expect(sub.snapshot.terminals.map((t: any) => t.address).sort()).toEqual(["t1", "t2", "t3"]);
    c.close();
  });

  it("4a. push: a blocked agent produces exactly one push after the grace period, with the needs-you title and the deep link", async () => {
    await api.pushKey(token);
    await api.subscribe(token, { endpoint: push.endpoint("phone"), keys: browser.keys() }, "e2e-browser");
    expect(await api.prefs(token)).toMatchObject({ needsYou: true, hideText: false });
    expect((await host.statusObject()).push).toBe(true);

    const t0 = Date.now();
    core.setStatus("t1", "blocked", { title: "Edit limit.ts?" });
    await pushed(1);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(GRACE_MS - 20);
    const p = decrypted(0);
    expect(p.t).toMatch(/needs you$/);
    expect(p.u).toBe(`/#/t/${encodeURIComponent(thisMachineName())}/t1`);
    expect(p.tag).toBe(`${thisMachineName()}/t1`);
    expect(push.received[0]!.headers.urgency).toBe("high");
  });

  it("4b. push: an agent answered within the grace period sends nothing (and the first one is not sent twice)", async () => {
    core.setStatus("t2", "blocked");
    core.setStatus("t2", "working"); // answered at once
    core.setStatus("t3", "blocked"); // stays blocked: its push is the next one
    await pushed(2);
    expect(decrypted(1).u).toBe(`/#/t/${encodeURIComponent(thisMachineName())}/t3`);
    expect(push.received).toHaveLength(2); // t1 once, t3 once, t2 never
  });

  it("5. revoke: the token is refused by the API and by /ssh, the subscription and the keys are gone", async () => {
    const run = control("revoke", { name: "e2e-phone" });
    expect(await run.result).toMatchObject({ ok: true, name: "e2e-phone" });
    expect(run.events.map((e) => e.name)).toEqual(expect.arrayContaining(["revoked", "key-removed"]));

    await expect(api.machines(token)).rejects.toMatchObject({ status: 401 });
    await expect(api.prefs(token)).rejects.toBeInstanceOf(HostApiError);
    await expect(connect()).rejects.toBeInstanceOf(RelayError);

    const test = await control("push-test").result as { results: unknown[] };
    expect(test.results).toEqual([]); // no subscriptions left
    expect((await host.statusObject()).push).toBe(false);
    expect(authorizedBlobs(localHome)).toBe(0);
    expect(new DeviceStore(host.state).all()).toEqual([]);
    expect(push.received).toHaveLength(2); // nothing was sent to the revoked phone
  });

  it("6. stop: tailscale serve is back to how it was, and funnel was never touched", async () => {
    await teardownServe({ run: ts.run, state: host.state, bin: "tailscale", out: () => {} });
    expect(ts.doc).toEqual({ TCP: {}, Web: {} });
    expect(serveFile(host.state).load()).toBeNull();
    expect(ts.calls.filter((a) => a[1] !== "status").map((a) => a.join(" "))).toEqual([
      `serve --bg --https=443 http://127.0.0.1:${host.http.port}`,
      "serve --https=443 off",
    ]);
    await host.shutdown();
    await host.done;
    expect(existsSync(host.control.socketPath)).toBe(false);
  });
});
