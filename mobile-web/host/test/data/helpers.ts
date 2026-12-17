/**
 * Test helpers for the host data features. Everything here is a fake; nothing reaches a real
 * core, ez, fr, gh, git or ~/.config.
 *
 * scriptedCore(fake, scripts)   wraps a FakeCore (app/src/demo/fake-core) so a host's CoreLink can also answer the
 *                               methods the FakeCore lacks. `scripts` maps a method to `(params, call) => result`
 *                               (sync or async; throw to answer an RPC error):
 *                                 "machine.exec": ({argv, on, cwd, env, timeout}) => {code, stdout, stderr}
 *                                    stdout/stderr are PLAIN text in the script; the helper base64-encodes stdout as
 *                                    the real core does. Return a string for stdout with code 0.
 *                                 "doc.set":      ({name, value, version, on}) => {version}
 *                                 "file.read":    ({path, on}) => string | {text}
 *                               (any other method may be scripted the same way, and overrides the FakeCore's.)
 *                               Returns { connect(): Transport, calls, callsOf(method), fake }. `calls` records
 *                               EVERY rpc (also the ones the FakeCore answered), in order, as {method, params}.
 *                               Pass `core.connect` as the host's `coreTransport`.
 * execScript(table)             a ready `machine.exec` script: keys are "cmd arg arg" (argv joined) or "on:<machine> cmd arg";
 *                               values a RunResult-like object or a string (stdout). No match: code 127.
 * dataHost(opts)                a started Host (pairing + the data module) with a FakeCore, a fake runner and ONE paired
 *                               device. Options: { machine?: DemoMachine (default: empty), scripts?, runner? (a table for
 *                               fakeRunner or a CommandRunner), features?, machineName? ("testbox"), lingerMs?, env? }.
 *                               Returns { host, base, token, device, data, core, fake, runner, get, post, del, stream, stop }.
 *                               `get/post/del(path, body?)` use the token and return {status, json}.
 *                               `stream(path)` opens the event stream and returns { events (parsed so far), next(n?), comments, close() }.
 * waitFor(fn, ms)               polls until fn() is truthy (real timers).
 */
import { afterEach } from "vitest";
import { FakeCore } from "../../../app/src/demo/fake-core";
import type { DemoMachine } from "../../../app/src/demo/fake-core";
import { DATA, FrameDecoder, encodeFrame } from "../../../app/src/core/frames";
import type { Transport } from "../../../app/src/transport";
import { Host } from "../../src/host.ts";
import { createPairing, type Pairing } from "../../src/pairing/pair.ts";
import { startData, type DataHandle, type DataOptions } from "../../src/data/index.ts";
import type { CommandRunner, RunResult } from "../../src/runner.ts";
import type { SpawnFn } from "../../src/spawn-transport.ts";
import { State } from "../../src/state.ts";
import { emptyMachine, fakeRunner, makeDist, tmpDir, tmpHome } from "../helpers.ts";
import { fakeSsh } from "../pairing/helpers.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();

export type Script = (params: any, call: RpcCall) => unknown | Promise<unknown>;
export interface RpcCall { method: string; params: any }
export interface ScriptedCore {
  connect(): Transport;
  calls: RpcCall[];
  callsOf(method: string): any[];
  fake: FakeCore;
}

export class ScriptError extends Error {
  constructor(readonly rpc: { message: string; data?: unknown }) { super(rpc.message); }
}

/** Wraps `fake.connect()`: scripted methods are answered here, everything else goes to the FakeCore. */
export function scriptedCore(fake: FakeCore, scripts: Record<string, Script> = {}): ScriptedCore {
  const calls: RpcCall[] = [];
  const connect = (): Transport => {
    const inner = fake.connect();
    const out: ((b: Uint8Array) => void)[] = [];
    inner.onData((b) => { for (const cb of out) cb(b); });
    const decoder = new FrameDecoder();
    let helloDone = false;
    let pending = "";
    const reply = (id: number, body: object) => queueMicrotask(() => {
      const frame = encodeFrame(0, DATA, enc.encode(JSON.stringify({ jsonrpc: "2.0", id, ...body })));
      for (const cb of out) cb(frame);
    });
    const frames = (bytes: Uint8Array) => {
      for (const f of decoder.push(bytes)) {
        if (f.channel === 0 && f.kind === DATA) {
          const req = JSON.parse(dec.decode(f.payload)) as { id: number; method: string; params?: any };
          const call = { method: req.method, params: req.params ?? {} };
          calls.push(call);
          const script = scripts[req.method];
          if (script) {
            Promise.resolve().then(() => script(call.params, call)).then(
              (result) => reply(req.id, { result: req.method === "machine.exec" ? encodeExec(result) : (result ?? null) }),
              (e) => reply(req.id, { error: e instanceof ScriptError ? e.rpc : { message: String((e as Error).message) } }),
            );
            continue;
          }
        }
        inner.write(encodeFrame(f.channel, f.kind, f.payload));
      }
    };
    return {
      write(bytes) {
        if (helloDone) return frames(bytes);
        pending += dec.decode(bytes);
        const nl = pending.indexOf("\n");
        if (nl < 0) return;
        helloDone = true;
        inner.write(enc.encode(pending.slice(0, nl + 1)));
        const rest = enc.encode(pending.slice(nl + 1));
        if (rest.length) frames(rest);
      },
      onData: (cb) => { out.push(cb); },
      onStderr: () => {},
      onClose: (cb) => inner.onClose(cb),
      close: () => inner.close(),
    } as Transport;
  };
  return { connect, calls, callsOf: (m) => calls.filter((c) => c.method === m).map((c) => c.params), fake };
}

/** `machine.exec` answers: plain text in the script, base64 stdout on the wire. */
function encodeExec(r: unknown): unknown {
  if (typeof r === "string") return { code: 0, stdout: Buffer.from(r).toString("base64"), stderr: "" };
  const o = (r ?? {}) as { code?: number; stdout?: string; stderr?: string };
  return { code: o.code ?? 0, stdout: Buffer.from(o.stdout ?? "").toString("base64"), stderr: o.stderr ?? "" };
}

/** A `machine.exec` script over a table: "cmd arg arg" (any machine) or "on:<machine> cmd arg". No match: code 127. */
export function execScript(table: Record<string, Partial<RunResult> | string>): Script {
  return ({ argv, on }: { argv: string[]; on?: string }) => {
    const key = argv.join(" ");
    const hit = (on ? table[`on:${on} ${key}`] : undefined) ?? table[key];
    if (hit === undefined) return { code: 127, stdout: "", stderr: `${argv[0]}: not found` };
    return typeof hit === "string" ? hit : { code: 0, stdout: "", stderr: "", ...hit };
  };
}

export interface StreamEvent { event: string; data: any }
export interface OpenStream {
  events: StreamEvent[];
  comments: number;
  status: number;
  /** Resolves with the next `n` events beyond those already returned by earlier `next` calls. */
  next(n?: number): Promise<StreamEvent[]>;
  closed: Promise<void>;
  close(): void;
}

export interface DataHostOptions extends DataOptions {
  machine?: DemoMachine;
  scripts?: Record<string, Script>;
  runner?: CommandRunner | Record<string, Partial<RunResult> | string>;
  env?: NodeJS.ProcessEnv;
  /** The host's `spawn` (the bridge to a remote machine's port). */
  spawn?: SpawnFn;
}

export interface DataHostHarness {
  host: Host;
  base: string;
  token: string;
  device: { id: string; name: string };
  pairing: Pairing;
  data: DataHandle;
  core: ScriptedCore;
  fake: FakeCore;
  runner: CommandRunner & { calls?: string[] };
  get(path: string, token?: string | null): Promise<{ status: number; json: any }>;
  post(path: string, body?: unknown, token?: string | null): Promise<{ status: number; json: any }>;
  del(path: string, token?: string | null): Promise<{ status: number; json: any }>;
  stream(path: string, token?: string | null): Promise<OpenStream>;
  stop(): Promise<void>;
}

const started: Host[] = [];
const openStreams: OpenStream[] = [];
afterEach(async () => {
  for (const s of openStreams.splice(0)) s.close();
  for (const h of started.splice(0)) await h.shutdown();
});

export async function dataHost(opts: DataHostOptions = {}): Promise<DataHostHarness> {
  const fake = new FakeCore(opts.machine ?? emptyMachine());
  const core = scriptedCore(fake, opts.scripts);
  const runner = (typeof opts.runner === "function" ? opts.runner : fakeRunner(opts.runner ?? {})) as DataHostHarness["runner"];
  const ssh = fakeSsh();
  const home = tmpDir("hh-");
  let pairing!: Pairing;
  let data!: DataHandle;
  const host = new Host({
    state: new State({ dir: tmpHome() }), dist: makeDist(), port: 0, log: () => {},
    env: { HOME: home, PATH: process.env.PATH, ...(opts.env ?? {}) },
    runner: async (cmd, args, o) => (cmd === "ssh-keygen" ? ssh.runner(cmd, args, o) : runner(cmd, args, o)),
    coreTransport: core.connect,
    ...(opts.spawn ? { spawn: opts.spawn } : {}),
    modules: [
      (h) => { pairing = createPairing(h, { listCore: async () => ({ machines: [] }), hostname: "testbox.local", username: "tester" }); },
      async (h) => { data = await startData(h, { machineName: "testbox", ...opts }); },
    ],
  });
  await host.start();
  started.push(host);
  await host.core.whenConnected(2000);
  const { device, token } = pairing.devices.create({ name: "test phone", publicKeyLine: "ssh-ed25519 AAAA test", fingerprint: "SHA256:test" });
  const base = `http://127.0.0.1:${host.http.port}`;
  const call = async (method: string, path: string, body?: unknown, tok: string | null = token) => {
    const r = await fetch(base + path, {
      method,
      headers: { ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    let json: any; try { json = text ? JSON.parse(text) : undefined; } catch { json = text; }
    return { status: r.status, json };
  };
  const stream = async (path: string, tok: string | null = token): Promise<OpenStream> => {
    const ac = new AbortController();
    const r = await fetch(base + path, { headers: tok ? { Authorization: `Bearer ${tok}` } : {}, signal: ac.signal });
    const events: StreamEvent[] = [];
    const s: OpenStream = { events, comments: 0, status: r.status, next: undefined as never, closed: undefined as never, close: () => ac.abort() };
    let taken = 0;
    const waiters: (() => void)[] = [];
    let resolveClosed!: () => void;
    s.closed = new Promise<void>((res) => { resolveClosed = res; });
    s.next = async (n = 1) => {
      const deadline = Date.now() + 3000;
      while (events.length < taken + n) {
        if (Date.now() > deadline) throw new Error(`stream: waited for ${n} events, have ${events.length - taken}`);
        await new Promise<void>((res) => { waiters.push(res); setTimeout(res, 20); });
      }
      const out = events.slice(taken, taken + n);
      taken += n;
      return out;
    };
    openStreams.push(s);
    if (r.status !== 200 || !r.body) { resolveClosed(); return s; }
    void (async () => {
      const reader = r.body!.getReader();
      let buf = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, i); buf = buf.slice(i + 2);
            if (block.startsWith(":")) { s.comments++; continue; }
            const ev = /^event: (.*)$/m.exec(block)?.[1];
            const dataLine = /^data: (.*)$/m.exec(block)?.[1];
            if (ev) events.push({ event: ev, data: dataLine ? JSON.parse(dataLine) : undefined });
            for (const w of waiters.splice(0)) w();
          }
        }
      } catch { /* aborted */ }
      resolveClosed();
    })();
    return s;
  };
  return {
    host, base, token, device: { id: device.id, name: device.name }, pairing, data, core, fake, runner,
    get: (p, t) => call("GET", p, undefined, t),
    post: (p, b = {}, t) => call("POST", p, b, t),
    del: (p, t) => call("DELETE", p, undefined, t),
    stream, stop: () => host.shutdown(),
  };
}

export async function waitFor(fn: () => unknown, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}


