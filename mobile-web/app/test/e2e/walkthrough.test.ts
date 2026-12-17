/**
 * The spec scenarios end to end, in Node, with the real pieces: the real relay (`startRelay`), an
 * in-process ssh2 server that runs the fake herdr-core on `HC_CONNECT_COMMAND`, the real device key and
 * `openHerdrTransport` (browser WebCrypto path), and the app's services (MachineStore + MachineManager).
 * The `it`s share one setup and run in order.
 */
import "fake-indexeddb/auto";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import WebSocketNode from "ws";
import { Server as SshServer, utils } from "ssh2";
import type { Connection, ServerChannel } from "ssh2";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The SSH library picks its WebCrypto algorithms (what a browser uses) only when `self` exists.
vi.hoisted(() => {
  (globalThis as { self?: unknown }).self = globalThis;
});
import { startRelay } from "../../../relay/src/relay";
import { FakeCore, agent, block, claudeScreen, plain } from "../../src/demo/fake-core";
import type { DemoMachine } from "../../src/demo/fake-core";
import { CORE_MIN_VERSION } from "../../src/core/core-version";
import { FrameDecoder, DATA } from "../../src/core/frames";
import { MachineStore, startAgent } from "../../src/core";
import type { VisibilitySource } from "../../src/core";
import { loadOrCreateDeviceKey } from "../../src/ssh/keys";
import { HC_CONNECT_COMMAND, HostKeyChangedError, openHerdrTransport } from "../../src/ssh/ssh";
import { buildPrSheet, buildPrsModel, findPr, reviewerThreads } from "../../src/model/prs";
import { createServices } from "../../src/ui/services";
import type { Services } from "../../src/ui/services";
import type { Transport } from "../../src/transport";

const TOKEN = "e2e-token";
const enc = new TextEncoder();
const dec = new TextDecoder();

// ------------------------------------------------------------------ the machine side

const fingerprintOf = (pub: string) => "SHA256:" + createHash("sha256").update((utils.parseKey(pub) as any).getPublicSSH()).digest("base64").replace(/=+$/, "");

/** ssh2's ed25519 generator now and then writes a private key its own parser rejects: draw again. */
function newHostKey(): { private: string; public: string } {
  for (let i = 0; i < 20; i++) {
    const k = utils.generateKeyPairSync("ed25519");
    if (!(utils.parseKey(k.private) instanceof Error)) return k;
  }
  throw new Error("could not generate a host key");
}

/** The computer's pull-requests document: a failing PR with threads, and a merged one. */
function prDoc() {
  const base = { author: "me", draft: false, conflict: false, queued: null, review: null, ci: "none", ci_counts: { pass: 0, fail: 0, pending: 0, skipped: 0 }, checks: [], threads: { human: 0, bot: 0 }, merged_at: null };
  return {
    v: 1, polled_at: Date.now() - 30_000, error: null,
    repos: {
      "acme/app": {
        error: null,
        open: [{
          ...base, number: 412, title: "DR-1234 add mobile tree", branch: "mobile-tree", url: "https://github.com/acme/app/pull/412", ci: "fail",
          ci_counts: { pass: 14, fail: 1, pending: 0, skipped: 0 }, checks: [{ name: "lint", state: "failure", url: "https://github.com/acme/app/actions/runs/1" }],
          threads: { human: 1, bot: 0 }, unresolved: [{ author: "sam", bot: false, at: new Date().toISOString(), body: "Rename this.", path: "src/a.ts", url: "https://github.com/acme/app/pull/412#r1", replies: 0 }],
        }],
        merged: [{ ...base, number: 38, title: "Add retry", branch: "retry", url: "https://github.com/acme/app/pull/38", merged_at: new Date(Date.now() - 3600_000).toISOString() }],
      },
    },
  };
}

function machineFixture(): DemoMachine {
  return {
    version: "0.1.14",
    installed: ["claude"],
    terminals: [
      agent("t1", "claude-code", "/home/me/api", "blocked", { turn: 0, labels: { "herdr.seen": "0" }, title: "Edit limit.ts?", screen: claudeScreen("/home/me/api", "limit", [], "Do you want to make this edit?\r\n") }),
      agent("t2", "codex", "/home/me/web", "working", { turn: 1, labels: { "herdr.seen": "1" } }),
      agent("t3", "claude-code", "/home/me/api", "idle", { turn: 2, labels: { "herdr.seen": "2" } }),
      plain("t4", "shell", "/home/me/api", "bash", "$ "),
    ],
    docs: { "herdr.pull-requests": prDoc() },
    spaces: [
      { id: "s-api", name: "api", folder: "/home/me/api", tabs: [{ id: "c1", name: "agents", root: { id: "r1", type: "row", children: [block("p1", "t1"), block("p3", "t3")] } }] },
      { id: "s-web", name: "web", folder: "/home/me/web", tabs: [{ id: "c2", name: "work", root: block("p2", "t2") }] },
    ],
  };
}

/** Records the JSON-RPC calls a connection makes (channel 0), then passes everything to the core. */
function loggedTransport(inner: Transport, log: { method: string; params: any }[]): Transport {
  const decoder = new FrameDecoder();
  let helloSeen = false;
  let pending = "";
  return {
    ...inner,
    write(bytes) {
      let rest = bytes;
      if (!helloSeen) {
        pending += dec.decode(bytes);
        const nl = pending.indexOf("\n");
        if (nl >= 0) { helloSeen = true; rest = enc.encode(pending.slice(nl + 1)); }
        else rest = new Uint8Array(0);
      }
      for (const f of decoder.push(rest)) {
        if (f.channel === 0 && f.kind === DATA) {
          try {
            const req = JSON.parse(dec.decode(f.payload));
            if (req.method) log.push({ method: req.method, params: req.params });
          } catch { /* not JSON */ }
        }
      }
      inner.write(bytes);
    },
    onData: (cb) => inner.onData(cb),
    onStderr: (cb) => inner.onStderr(cb),
    onClose: (cb) => inner.onClose(cb),
    close: () => inner.close(),
  };
}

interface Sshd {
  port: number;
  fingerprint: string;
  clients: Set<Connection>;
  dropAll(): void;
  close(): Promise<void>;
}

async function startSshd(host: { private: string; public: string }, authorized: string[], core: FakeCore, rpcLog: { method: string; params: any }[], commands: string[], port = 0): Promise<Sshd> {
  const clients = new Set<Connection>();
  const server = new SshServer({ hostKeys: [host.private] }, (client) => {
    clients.add(client);
    client.on("close", () => clients.delete(client));
    client.on("error", () => {});
    client.on("authentication", (ctx) => {
      if (ctx.method !== "publickey") return ctx.reject(["publickey"]);
      const line = authorized.find((l) => Buffer.compare((utils.parseKey(l) as any).getPublicSSH(), ctx.key.data) === 0);
      if (!line) return ctx.reject(["publickey"]);
      if (ctx.signature && (utils.parseKey(line) as any).verify(ctx.blob, ctx.signature, ctx.hashAlgo) !== true) return ctx.reject(["publickey"]);
      ctx.accept();
    });
    client.on("ready", () => {
      client.on("session", (accept) => {
        accept().on("exec", (acceptExec, _reject, info) => {
          commands.push(info.command);
          const stream: ServerChannel = acceptExec();
          if (info.command !== HC_CONNECT_COMMAND) {
            stream.stderr.write("unexpected command");
            stream.exit(127);
            stream.end();
            return;
          }
          const t = loggedTransport(core.connect(), rpcLog);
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
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  return {
    port: (server.address() as AddressInfo).port,
    fingerprint: fingerprintOf(host.public),
    clients,
    dropAll: () => { for (const c of clients) c.end(); },
    close: async () => {
      for (const c of clients) c.end();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

// ------------------------------------------------------------------ helpers

/** A page-visibility source the test flips. */
function manualVisibility() {
  let visible = true;
  const cbs = new Set<(v: boolean) => void>();
  const source: VisibilitySource = {
    visible: () => visible,
    subscribe(cb) { cbs.add(cb); return () => cbs.delete(cb); },
  };
  return { source, set(v: boolean) { visible = v; for (const cb of [...cbs]) cb(v); } };
}

async function until(what: string, cond: () => boolean, services: Services, timeoutMs = 6000): Promise<void> {
  if (cond()) return;
  await new Promise<void>((resolve, reject) => {
    const off = services.machines.subscribe(check);
    const poll = setInterval(check, 20);
    const timer = setTimeout(() => done(new Error(`timed out waiting for ${what}`)), timeoutMs);
    function check() { if (cond()) done(); }
    function done(err?: Error) {
      off(); clearInterval(poll); clearTimeout(timer);
      if (err) reject(err); else resolve();
    }
  });
}

// ------------------------------------------------------------------ the walkthrough

describe("walkthrough: phone to herdr-core through the real relay and ssh", () => {
  const core = new FakeCore(machineFixture());
  const rpcLog: { method: string; params: any }[] = [];
  const commands: string[] = [];
  const vis = manualVisibility();
  let relay: { port: number; close(): Promise<void> };
  let sshd: Sshd;
  let hostA: { private: string; public: string };
  let services: Services;
  let publicKeyLine: string;
  let machineId: string;
  const session = () => services.machines.get(machineId)!;
  const rowsOf = (group: string) => services.machines.inbox().filter((r) => r.group === group).map((r) => r.address);

  beforeAll(async () => {
    const key = await loadOrCreateDeviceKey("e2e");
    publicKeyLine = key.publicKeyLine;
    hostA = newHostKey();
    sshd = await startSshd(hostA, [publicKeyLine], core, rpcLog, commands);
    relay = await startRelay({ port: 0, host: "127.0.0.1", token: TOKEN, allow: [`127.0.0.1:${sshd.port}`], connectTimeoutMs: 2000, log: () => {} });
    services = createServices({
      store: new MachineStore(null),
      open: (m, k, opts) => openHerdrTransport(m, k, { ...opts, WebSocketImpl: WebSocketNode as unknown as typeof WebSocket, timeoutMs: 5000 }),
      deviceKey: async () => key,
      visibility: vis.source,
    });
  });

  afterAll(async () => {
    services?.machines.dispose();
    await relay?.close();
    await sshd?.close();
  });

  const config = () => ({ name: "vps", host: "127.0.0.1", user: "me", port: sshd.port, relayUrl: `ws://127.0.0.1:${relay.port}`, relayToken: TOKEN });

  it("1. add machine: the host key is asked once, pinned on accept, and the machine connects with the core's version", async () => {
    const asked: string[] = [];
    const tested = await services.testConnection({ id: "new", ...config() }, async (fp) => (asked.push(fp), true));
    expect(asked).toEqual([sshd.fingerprint]);
    expect(tested).toEqual({ version: "0.1.14", fingerprint: sshd.fingerprint });
    expect(CORE_MIN_VERSION <= "0.1.14").toBe(true);

    const saved = services.store.add({ ...config(), hostKeyFingerprint: tested.fingerprint });
    machineId = saved.id;
    expect(services.store.get(machineId)?.hostKeyFingerprint).toBe(sshd.fingerprint);
    await until("connected", () => session()?.state.status.kind === "connected", services);
    expect(session().state.version).toBe("0.1.14");
    expect(commands.every((c) => c === HC_CONNECT_COMMAND)).toBe(true);
  });

  it("2. inbox: agents are grouped and the blocked one needs you", async () => {
    await until("inbox", () => services.machines.inbox().length === 3, services);
    expect(rowsOf("needs-you")).toEqual(["t1"]);
    expect(rowsOf("working")).toEqual(["t2"]);
    expect(rowsOf("idle")).toEqual(["t3"]);
    expect(services.machines.inbox().map((r) => r.address)).not.toContain("t4"); // a plain shell is no agent
    expect(services.machines.inbox()[0]).toMatchObject({ address: "t1", program: "claude", place: "api", machineName: "vps" });
  });

  it("3. answer a blocked agent: input reaches it; a finished turn seen on screen writes herdr.seen", async () => {
    const c = session().connectedCore!;
    let screen = "";
    const attached = await c.attach("t1", { cols: 80, rows: 24 }, (item) => {
      if (item.kind === "data") { screen += dec.decode(item.bytes); c.credit(attached.channel, item.bytes.length); }
    });
    session().seen.open("t1");
    await until("screen", () => screen.includes("Do you want to make this edit?"), services);

    c.input(attached.channel, enc.encode("y\r"));
    await until("the core reacted to y", () => screen.includes("Update(src/middleware/limit.ts)"), services);
    await until("t1 working", () => rowsOf("working").includes("t1"), services);
    expect(rowsOf("needs-you")).toEqual([]);

    // The agent finishes its turn while the screen is visible and the app is in front.
    core.output("t1", "All done.\r\n");
    core.setStatus("t1", "idle", { turn: 1 });
    await until("seen written", () => core.find("t1")!.labels["herdr.seen"] === "1", services);
    expect(rpcLog.some((r) => r.method === "terminal.label" && r.params.terminal === "t1" && r.params.labels["herdr.seen"] === "1")).toBe(true);
    await until("t1 no longer done", () => rowsOf("idle").includes("t1"), services); // seen caught up with the turn

    session().seen.close("t1");
    c.detach(attached.channel);
  });

  it("4. spaces: the layout lists spaces, tabs and terminals, read only", async () => {
    await until("layout", () => session().state.layout.spaces.length === 2, services);
    const layout = session().state.layout;
    expect(layout.spaces.map((s) => [s.id, s.name])).toEqual([["s-api", "api"], ["s-web", "web"]]);
    expect(layout.spaces[0].tabs[0]).toMatchObject({ id: "c1", name: "agents", terminals: ["t1", "t3"] });
    expect(layout.spaces[1].tabs[0].terminals).toEqual(["t2"]);
    expect(rpcLog.some((r) => r.method === "doc.get")).toBe(true);
    expect(rpcLog.some((r) => r.method === "doc.set")).toBe(false);
  });

  it("4b. pull requests: the document is read from the core, and the PR and threads sheets come from it", async () => {
    await until("prs doc", () => session().state.prs !== undefined, services);
    const model = buildPrsModel(session().state.prs, { now: Date.now() });
    if (model.kind !== "ok") throw new Error("expected a readable document");
    expect(model.subtitle).toMatch(/^1 open · checked \d+s ago$/);
    expect(model.repos[0]!.rows.map((r) => r.label)).toEqual(["#412", "#38"]);
    const found = findPr(session().state.prs, 412, "acme/app")!;
    const sheet = buildPrSheet(found.pr, { now: Date.now(), slug: found.slug });
    expect(sheet.checks?.items.map((c) => c.name)).toEqual(["lint"]);
    expect(sheet.chips).toEqual([{ who: "sam", bot: false, count: 1 }]);
    expect(reviewerThreads(found.pr, "sam", Date.now())).toMatchObject({ header: "sam · 1 unresolved", more: 0 });
    expect(rpcLog.some((r) => r.method === "doc.get" && r.params.name === "herdr.pull-requests")).toBe(true);
    expect(rpcLog.some((r) => r.method === "doc.set")).toBe(false);
  });

  it("5. start an agent: terminal.run carries the labels and keep; the new terminal shows in the inbox", async () => {
    const address = await startAgent(session(), { program: "claude", cwd: "/home/me/api", prompt: "add tests", cols: 80, rows: 24, space: "s-api" });
    const run = rpcLog.filter((r) => r.method === "terminal.run").pop()!;
    expect(run.params).toMatchObject({ keep: true, cwd: "/home/me/api", labels: { "herdr.seen": "0", "herdr.space": "s-api" } });
    expect(run.params.argv.at(-1)).toBe("add tests");
    expect(core.find(address)!.labels).toMatchObject({ "herdr.seen": "0", "herdr.space": "s-api" });
    await until("new row", () => services.machines.inbox().some((r) => r.address === address), services);
    expect(services.machines.inbox().find((r) => r.address === address)).toMatchObject({ group: "working", program: "claude" });
  });

  it("6. sleep and wake: a dropped connection shows as unreachable, then reconnects and resubscribes on return", async () => {
    const epoch = session().state.epoch;
    vis.set(false);
    sshd.dropAll();
    await until("not connected", () => session().state.status.kind !== "connected", services);
    expect(session().state.status.kind).toBe("unreachable");
    expect(machineIsConnected()).toBe(false);

    vis.set(true); // the phone wakes: retry now, no backoff wait
    await until("reconnected", () => session().state.status.kind === "connected" && session().state.epoch > epoch, services);
    expect(session().state.rows.length).toBeGreaterThanOrEqual(4);
    expect(rowsOf("needs-you")).toEqual([]);
    expect(services.machines.inbox().map((r) => r.address)).toEqual(expect.arrayContaining(["t1", "t2", "t3"]));
    expect(rpcLog.filter((r) => r.method === "events.subscribe").length).toBeGreaterThanOrEqual(2);
    // and live events flow again
    core.setStatus("t2", "blocked");
    await until("event after reconnect", () => rowsOf("needs-you").includes("t2"), services);
  });

  it("7. host key changed: the reconnect fails with both fingerprints and the machine is not connected", async () => {
    const pinned = sshd.fingerprint;
    const port = sshd.port;
    session().stop();
    await sshd.close();
    const hostB = newHostKey();
    sshd = await startSshd(hostB, [publicKeyLine], core, rpcLog, commands, port);
    expect(sshd.fingerprint).not.toBe(pinned);

    const key = await services.deviceKey();
    const err = await openHerdrTransport(services.store.get(machineId)!, key, {
      onHostKey: async () => { throw new Error("must not ask when a key is pinned"); },
      WebSocketImpl: WebSocketNode as unknown as typeof WebSocket,
      timeoutMs: 5000,
    }).then(() => null, (e) => e);
    expect(err).toBeInstanceOf(HostKeyChangedError);
    expect(err.expected).toBe(pinned);
    expect(err.actual).toBe(sshd.fingerprint);

    // Through the app's session as well: it ends in an error, never connected.
    session().start();
    await until("error", () => session().state.status.kind === "error", services);
    expect(session().state.status).toMatchObject({ kind: "error", message: expect.stringContaining(sshd.fingerprint) });
    expect(services.problems.value[machineId]).toBeInstanceOf(HostKeyChangedError);
    expect(session().connectedCore).toBeUndefined();
  });

  it("never wrote a layout document in any scenario", () => {
    expect(rpcLog.length).toBeGreaterThan(5);
    expect(rpcLog.filter((r) => r.method === "doc.set")).toEqual([]);
  });

  function machineIsConnected() { return session().connectedCore !== undefined; }
});
