/**
 * Demo mode only: an in-browser stand-in for one machine's herdr-core that
 * speaks the real framed protocol (hello line, then frames; JSON-RPC on
 * channel 0). Enough for looking at every screen: events.subscribe with a
 * snapshot and changes over time, doc.get, terminal.attach streaming ANSI and
 * echoing input, terminal.run, terminal.label, terminal.kill.
 */
import type { Transport } from "../transport";
import { CLOSE, DATA, FrameDecoder, RESIZE, encodeFrame } from "../core/frames";
import { USES } from "../core/hello";

const enc = new TextEncoder();
const dec = new TextDecoder();

export interface DemoTerminal {
  address: string;
  state: "live" | "finished";
  title: string;
  labels: Record<string, string>;
  status?: { state: string; app?: string };
  status_ms?: number;
  turn: number;
  cols: number;
  rows: number;
  pid: number;
  cwd: string;
  argv: string[];
  foreground?: { argv: string[]; cwd: string };
  /** The agent conversation it runs (the core's `session` field). */
  session?: { agent: string; id: string };
  /** Demo only: what the screen shows on attach. */
  screen: string;
  /** Demo only: hidden from the event stream (the agent check). */
  probe?: boolean;
  kind: "agent" | "shell" | "server";
  /** Shell line being typed. */
  line?: string;
}

export interface DemoSpace { id: string; name: string; folder: string; tabs: { id: string; name: string; root: any }[] }

/** A machine the fake core reaches (`machine.list`); its agents are the core's `<name>/tN` terminals. */
export interface DemoRemote {
  name: string;
  /** "connected", or why not ("unavailable", "needs_login"...). */
  state: string;
  why?: string;
  host?: string;
  installed?: string[];
  /** Its own layout document (local addresses, `t3`). */
  spaces?: DemoSpace[];
  /** Its own `herdr.conversations` document (read and written through `doc.get`/`doc.set` with `on`). */
  docs?: Record<string, unknown>;
}

export interface DemoMachine {
  version: string;
  /** Machines this core reaches: forwarded terminals, `doc.get`/`terminal.run` with `on`. */
  remotes?: DemoRemote[];
  terminals: DemoTerminal[];
  spaces: DemoSpace[];
  /** Other documents `doc.get` serves by name (`herdr.space-meta`, `herdr.pull-requests`, ...). */
  docs?: Record<string, unknown>;
  /** Agents installed there (the check's answer). */
  installed: string[];
  /** Timed changes after the first connection, ms → change. */
  script?: { at: number; run: (core: FakeCore) => void }[];
}

const C = {
  reset: "\x1b[0m", bold: "\x1b[1m", dim: "\x1b[2m",
  orange: "\x1b[38;2;240;136;62m", blue: "\x1b[38;2;88;166;255m", green: "\x1b[38;2;63;185;80m",
  gray: "\x1b[38;5;245m", red: "\x1b[38;2;248;81;73m", purple: "\x1b[38;5;141m", yellow: "\x1b[38;5;179m",
};
export const ansi = C;

const lines = (...l: string[]) => l.join("\r\n") + "\r\n";

export function claudeScreen(folder: string, task: string, steps: string[], tail = ""): string {
  return lines(
    `${C.orange}╭──────────────────────────────────────╮${C.reset}`,
    `${C.orange}│${C.reset} ${C.bold}✻ Welcome to Claude Code${C.reset}             ${C.orange}│${C.reset}`,
    `${C.orange}│${C.reset}   ${C.gray}cwd: ${folder}${C.reset}`,
    `${C.orange}╰──────────────────────────────────────╯${C.reset}`,
    "",
    `${C.gray}>${C.reset} ${task}`,
    "",
    ...steps.flatMap((s) => [`${C.green}⏺${C.reset} ${s}`, ""]),
  ) + tail;
}

export function blockedTail(file: string): string {
  return lines(
    `${C.orange}╭─ Edit file ─────────────────────────────╮${C.reset}`,
    `${C.orange}│${C.reset} ${C.bold}${file}${C.reset}`,
    `${C.orange}│${C.reset} ${C.red}- const limit = 10;${C.reset}`,
    `${C.orange}│${C.reset} ${C.green}+ const limit = Number(env.LIMIT ?? 50);${C.reset}`,
    `${C.orange}╰─────────────────────────────────────────╯${C.reset}`,
    ` Do you want to make this edit to ${C.bold}${file}${C.reset}?`,
    ` ${C.blue}❯ 1. Yes${C.reset}`,
    "   2. Yes, and don't ask again this session",
    "   3. No, and tell Claude what to do differently (esc)",
  );
}

export function serverScreen(): string {
  const out = [`${C.dim}> web@0.4.2 dev${C.reset}`, `${C.dim}> vite${C.reset}`, "", `  ${C.green}${C.bold}VITE${C.reset} ${C.green}v8.4.4${C.reset}  ready in ${C.bold}312${C.reset} ms`, "",
    `  ${C.green}➜${C.reset}  ${C.bold}Local${C.reset}:   ${C.blue}http://localhost:5173/${C.reset}`, `  ${C.green}➜${C.reset}  ${C.dim}Network: use --host to expose${C.reset}`, ""];
  for (let i = 0; i < 6; i++) out.push(`${C.dim}${10 + i}:4${i}:0${i} PM${C.reset} ${C.blue}[vite]${C.reset} hmr update ${C.dim}/src/components/Card${i}.tsx${C.reset}`);
  return lines(...out);
}

export const shellPrompt = (folder: string) => `${C.green}me@vps${C.reset}:${C.blue}${folder}${C.reset}$ `;

let pidSeq = 4100;

export function agent(address: string, app: string, folder: string, state: string, o: Partial<DemoTerminal> & { sinceMin?: number } = {}): DemoTerminal {
  const now = Date.now();
  return {
    address, state: "live", title: o.title ?? "", labels: o.labels ?? {}, status: { state, app },
    status_ms: now - (o.sinceMin ?? 3) * 60_000, turn: o.turn ?? 0, cols: 120, rows: 40, pid: pidSeq++,
    cwd: folder, argv: [app === "claude-code" ? "claude" : app], foreground: { argv: [app === "claude-code" ? "claude" : app], cwd: folder },
    screen: o.screen ?? "", kind: "agent",
    ...(o.session ? { session: o.session } : {}),
  };
}

export function plain(address: string, kind: "shell" | "server", folder: string, title: string, screen: string): DemoTerminal {
  const argv = kind === "server" ? ["npm", "run", "dev"] : ["bash"];
  return { address, state: "live", title, labels: {}, turn: 0, cols: 120, rows: 40, pid: pidSeq++, cwd: folder, argv, foreground: { argv, cwd: folder }, screen, kind };
}

export const block = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });
/** A web pane (`@web` block) showing `url`. */
export const webBlock = (id: string, url: string) => ({ id, type: "block", content: { mod: "@web", props: { url } } });

/** One machine's core: state shared by every connection made to it. */
export class FakeCore {
  seq = 1;
  docVersion = 1;
  private conns = new Set<Conn>();
  private started = false;
  private nextT: number;

  constructor(readonly m: DemoMachine) {
    this.nextT = Math.max(0, ...m.terminals.map((t) => Number(t.address.split("/").pop()!.slice(1)) || 0)) + 1;
  }

  /** A new `hc connect`. */
  connect(): Transport {
    const c = new Conn(this);
    this.conns.add(c);
    if (!this.started) {
      this.started = true;
      for (const s of this.m.script ?? []) setTimeout(() => s.run(this), s.at);
    }
    return c;
  }

  drop(c: Conn): void { this.conns.delete(c); }

  find(address: string): DemoTerminal | undefined { return this.m.terminals.find((t) => t.address === address); }

  record(t: DemoTerminal): Record<string, unknown> {
    const { screen: _s, probe: _p, kind: _k, line: _l, ...rest } = t;
    return rest;
  }

  listed(): Record<string, unknown>[] {
    return this.m.terminals.filter((t) => t.state === "live" && !t.probe).map((t) => this.record(t));
  }

  doc(on?: string | null): unknown {
    const spaces = on ? this.remote(on).spaces ?? [] : this.m.spaces;
    return { spaces: spaces.map((s) => ({ id: s.id, name: s.name, folder: s.folder, tabs: s.tabs })) };
  }

  /**
   * A document other than the layout: its `docs` value, or "never written" for the space-meta and
   * pull-requests names (so the legacy `ofir.*` read finds nothing too). Undefined: the layout.
   */
  namedDoc(name: unknown, on?: string | null): { value: unknown; version: number } | undefined {
    if (typeof name !== "string" || name === "herdr-app") return undefined;
    if (name === "herdr.conversations") {
      const held = this.written.get(`${on ?? ""}\0${name}`);
      if (held) return held;
      const seed = (on ? this.remote(on).docs : this.m.docs)?.[name];
      return { value: seed ?? null, version: seed === undefined ? 0 : 1 };
    }
    const kept = !on && this.m.docs && name in this.m.docs;
    if (kept) return { value: this.m.docs![name], version: this.docVersion };
    return /^(herdr|ofir)\.(space-meta|pull-requests)$/.test(name) ? { value: null, version: 0 } : undefined;
  }

  /** Documents written through `doc.set` (compare-and-set on the version), by `<on>\0<name>`. */
  private written = new Map<string, { value: unknown; version: number }>();

  /** `doc.set` for `herdr.conversations`: a stale version is a `conflict`, as the core answers. */
  setDoc(name: string, value: unknown, version: number, on?: string | null): { version: number } {
    const cur = this.namedDoc(name, on) ?? { value: null, version: 0 };
    if (name !== "herdr.conversations") throw new RpcFailure({ message: `${name} is not writable in the demo`, data: { kind: "invalid" } });
    if (version !== cur.version) throw new RpcFailure({ message: `${name}: version ${version} is not ${cur.version}`, data: { kind: "conflict" } });
    this.written.set(`${on ?? ""}\0${name}`, { value, version: cur.version + 1 });
    this.event("doc", "", { name, version: cur.version + 1 });
    return { version: cur.version + 1 };
  }

  /** A reached machine by name; throws the core's error when it is unknown or down. */
  remote(name: string): DemoRemote {
    const r = this.m.remotes?.find((x) => x.name === name);
    if (!r) throw new RpcFailure({ message: `unknown machine ${name}`, data: { kind: "not_found" } });
    if (r.state !== "connected") throw new RpcFailure({ message: r.why ?? `${name} is ${r.state}`, data: { kind: "unavailable" } });
    return r;
  }

  machineList(): unknown {
    return { machines: (this.m.remotes ?? []).map((r) => ({ name: r.name, id: r.name, host: r.host ?? r.name, target: r.host ?? r.name, via: false, state: r.state, ...(r.why ? { why: r.why } : {}) })) };
  }

  event(type: string, terminal: string, data: unknown): void {
    this.seq++;
    for (const c of this.conns) c.event(this.seq, type, terminal, data);
  }

  setStatus(address: string, state: string, more: Partial<Pick<DemoTerminal, "title" | "turn">> = {}): void {
    const t = this.find(address);
    if (!t?.status) return;
    t.status = { ...t.status, state };
    t.status_ms = Date.now();
    this.event("status", address, { status: t.status, status_ms: t.status_ms });
    if (more.title !== undefined) { t.title = more.title; this.event("title", address, { title: t.title }); }
    if (more.turn !== undefined) { t.turn = more.turn; this.event("turn", address, { turn: t.turn }); }
  }

  /** Bytes appear on every attached screen of `address`. */
  output(address: string, text: string): void {
    const t = this.find(address);
    if (t) t.screen += text;
    for (const c of this.conns) c.output(address, text);
  }

  finish(address: string, exit_code: number): void {
    const t = this.find(address);
    if (!t) return;
    t.state = "finished";
    this.event("finished", address, { exit_code, reason: null, signal: null, finished_ms: Date.now() });
    for (const c of this.conns) c.closeTerminal(address, { exit_code });
  }

  newAddress(): string { return `t${this.nextT++}`; }

  /**
   * What the desktop does with a terminal the host started for the phone: a new space with it, marked
   * new (`herdr.fresh`) until it is opened. Returns the terminal and the space ids.
   */
  spawnSpace(o: { folder: string; name?: string; terminal?: boolean; space?: string }): { address: string; space: string } {
    const address = this.newAddress();
    const space = o.space || `s-${address}`;
    const t = o.terminal ? plain(address, "shell", o.folder, "", shellPrompt(o.folder)) : agent(address, "claude-code", o.folder, "idle", { sinceMin: 0, turn: 1, screen: claudeScreen(o.folder, "(waiting for a prompt)", []) });
    t.labels = { "herdr.space": space, "herdr.fresh": "phone", "herdr.seen": "0" };
    this.m.terminals.push(t);
    this.m.spaces.push({ id: space, name: o.name || o.folder.split("/").filter(Boolean).pop() || "space", folder: o.folder, tabs: [{ id: `c-${address}`, name: "", root: block(`p-${address}`, address) }] });
    this.event("created", address, this.record(t));
    this.docChanged();
    return { address, space };
  }

  docChanged(): void {
    this.docVersion++;
    this.event("doc", "", { name: "herdr-app", version: this.docVersion });
  }
}

class RpcFailure extends Error {
  constructor(readonly rpc: unknown) { super("rpc"); }
}

/** One connection (`hc connect`) to a FakeCore. */
class Conn implements Transport {
  private dataCbs: ((b: Uint8Array) => void)[] = [];
  private closeCbs: ((r: string) => void)[] = [];
  private helloDone = false;
  private pending = "";
  private decoder = new FrameDecoder();
  private closed = false;
  private nextChannel = 2;
  private subs = new Set<number>();
  /** channel → address */
  private attached = new Map<number, string>();
  private timers = new Map<number, ReturnType<typeof setInterval>>();

  constructor(private core: FakeCore) {}

  write(bytes: Uint8Array): void {
    if (this.closed) return;
    if (!this.helloDone) {
      this.pending += dec.decode(bytes);
      const nl = this.pending.indexOf("\n");
      if (nl < 0) return;
      this.helloDone = true;
      const rest = enc.encode(this.pending.slice(nl + 1));
      this.later(() => this.emit(enc.encode(JSON.stringify({ jsonrpc: "2.0", id: 0, result: {
        generation: 1, version: this.core.m.version, methods: [...USES, "server.status"], features: ["automatic_input"],
      } }) + "\n")));
      if (rest.length) this.frames(rest);
      return;
    }
    this.frames(bytes);
  }
  onData(cb: (b: Uint8Array) => void): void { this.dataCbs.push(cb); }
  onStderr(): void {}
  onClose(cb: (r: string) => void): void { this.closeCbs.push(cb); }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const t of this.timers.values()) clearInterval(t);
    this.core.drop(this);
    for (const cb of this.closeCbs) cb("closed");
  }

  private later(f: () => void, ms = 30): void { setTimeout(() => { if (!this.closed) f(); }, ms); }
  private emit(b: Uint8Array): void { for (const cb of this.dataCbs) cb(b); }
  private send(channel: number, kind: number, payload: Uint8Array = new Uint8Array(0)): void {
    if (!this.closed) this.emit(encodeFrame(channel, kind, payload));
  }

  event(seq: number, type: string, terminal: string, data: unknown): void {
    const line = enc.encode(JSON.stringify({ method: "event", params: { seq, type, terminal, data } }) + "\n");
    for (const ch of this.subs) this.send(ch, DATA, line);
  }

  output(address: string, text: string): void {
    for (const [ch, a] of this.attached) if (a === address) this.send(ch, DATA, enc.encode(text));
  }

  closeTerminal(address: string, payload: unknown): void {
    for (const [ch, a] of [...this.attached]) {
      if (a !== address) continue;
      this.send(ch, CLOSE, enc.encode(JSON.stringify(payload)));
      this.stopChannel(ch);
    }
  }

  private stopChannel(ch: number): void {
    this.attached.delete(ch);
    clearInterval(this.timers.get(ch));
    this.timers.delete(ch);
  }

  private frames(bytes: Uint8Array): void {
    for (const f of this.decoder.push(bytes)) {
      if (f.channel === 0 && f.kind === DATA) this.rpc(JSON.parse(dec.decode(f.payload)));
      else if (f.kind === DATA) this.input(f.channel, f.payload);
      else if (f.kind === 6 /* AUTOMATIC_INPUT */) { /* engine replies: nothing to do */ }
      else if (f.kind === CLOSE) { this.subs.delete(f.channel); this.stopChannel(f.channel); }
      else if (f.kind === RESIZE) {
        const a = this.attached.get(f.channel);
        const t = a ? this.core.find(a) : undefined;
        if (t) {
          const v = new DataView(f.payload.buffer, f.payload.byteOffset, 4);
          t.cols = v.getUint16(0, true);
          t.rows = v.getUint16(2, true);
        }
      }
    }
  }

  private rpc(req: { id: number; method: string; params: any }): void {
    let result: unknown;
    let after: (() => void) | undefined;
    try {
      [result, after] = this.handle(req.method, req.params ?? {});
    } catch (e) {
      const error = e instanceof RpcFailure ? e.rpc : { message: String((e as Error).message) };
      this.later(() => this.send(0, DATA, enc.encode(JSON.stringify({ jsonrpc: "2.0", id: req.id, error }))));
      return;
    }
    this.later(() => {
      this.send(0, DATA, enc.encode(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: result ?? null })));
      after?.();
    });
  }

  private handle(method: string, p: any): [unknown, (() => void)?] {
    const core = this.core;
    switch (method) {
      case "events.subscribe": {
        const ch = this.nextChannel++;
        this.subs.add(ch);
        return [{ channel: ch, seq: core.seq, terminals: core.listed() }];
      }
      case "doc.get": {
        const named = core.namedDoc(p.name, p.on);
        if (named) return [named];
        return [{ value: core.doc(p.on), version: core.docVersion }];
      }
      case "doc.set":
        return [core.setDoc(p.name, p.value, p.version, p.on)];
      case "machine.list":
        return [core.machineList()];
      case "server.status":
        return [{ ok: true }];
      case "terminal.attach": {
        const t = core.find(p.terminal);
        if (!t || t.state !== "live") throw new RpcFailure({ message: `no terminal ${p.terminal}`, data: { kind: "not_found" } });
        const ch = this.nextChannel++;
        this.attached.set(ch, t.address);
        t.cols = p.cols; t.rows = p.rows;
        return [{ channel: ch, terminal: core.record(t), automatic_input: true }, () => this.startStream(ch, t)];
      }
      case "terminal.run": return this.run(p);
      case "terminal.kill": {
        const t = core.find(p.terminal);
        if (t) { core.m.terminals = core.m.terminals.filter((x) => x !== t); if (!t.probe) core.event("removed", t.address, {}); }
        return [{}];
      }
      case "terminal.label": {
        const t = core.find(p.terminal);
        if (!t) throw new RpcFailure({ message: `no terminal ${p.terminal}`, data: { kind: "not_found" } });
        t.labels = { ...t.labels, ...p.labels };
        return [{}, () => core.event("labels", t.address, { labels: t.labels, record: core.record(t) })];
      }
      case "terminal.send": {
        if (!core.find(p.terminal)) throw new RpcFailure({ message: `no terminal ${p.terminal}`, data: { kind: "not_found" } });
        return [{}];
      }
      case "terminal.list": return [{ terminals: core.listed() }];
      default:
        throw new RpcFailure({ message: `unknown method ${method}`, data: { kind: "unknown_method" } });
    }
  }

  private run(p: any): [unknown, (() => void)?] {
    const core = this.core;
    const argv: string[] = p.argv ?? [];
    const script = argv[2] ?? "";
    const on: string | null = p.on ?? null;
    const remote = on ? core.remote(on) : undefined;
    const address = on ? `${on}/${core.newAddress()}` : core.newAddress();
    if (script.includes("herdr-check-complete")) {
      const out = (remote ? remote.installed ?? [] : core.m.installed).map((n) => `herdr-has:${n}\r\n`).join("") + "\r\nherdr-check-complete\r\n";
      core.m.terminals.push({ ...plain(address, "shell", "~", "", out), probe: true });
      return [{ address }];
    }
    const cwd: string = p.cwd ?? "~";
    if (/missing|nope|does-not-exist/.test(cwd)) {
      throw new RpcFailure({ message: `cannot start in ${cwd}: no such directory`, data: { kind: "bad_cwd" } });
    }
    const command = argv.slice(4);
    const program = command[0] ?? "sh";
    const prompt = command.length > 1 ? command[command.length - 1] : "";
    const app = program === "claude" ? "claude-code" : program;
    const t = agent(address, app, cwd, "working", {
      sinceMin: 0, labels: { ...(p.labels ?? {}) },
      screen: claudeScreen(cwd, prompt || "(waiting for a prompt)", prompt ? ["Reading the project…"] : []),
    });
    t.cols = p.size?.cols ?? 80; t.rows = p.size?.rows ?? 24;
    core.m.terminals.push(t);
    return [{ address }, () => {
      core.event("created", address, core.record(t));
      // The desktop adopts a labeled terminal as a new tab in its space.
      const space = (remote ? remote.spaces ?? [] : core.m.spaces).find((s) => s.id === p.labels?.["herdr.space"]);
      if (space) {
        // In the machine's own document, under its own address (`t9`).
        const local = address.split("/").pop()!;
        space.tabs.push({ id: `c-${local}`, name: program, root: block(`p-${local}`, local) });
        setTimeout(() => core.docChanged(), 400);
      }
      setTimeout(() => core.output(address, `${C.green}⏺${C.reset} Looked at ${cwd}: 14 files.\r\n\r\n`), 2500);
      setTimeout(() => { core.output(address, `${C.green}⏺${C.reset} Done. Tell me what to do next.\r\n\r\n${C.gray}>${C.reset} `); core.setStatus(address, "idle", { turn: 1 }); }, 7000);
    }];
  }

  private startStream(ch: number, t: DemoTerminal): void {
    if (!this.attached.has(ch)) return;
    this.send(ch, DATA, enc.encode(t.screen));
    if (t.probe) {
      setTimeout(() => {
        if (!this.attached.has(ch)) return;
        this.send(ch, CLOSE, enc.encode(JSON.stringify({ exit_code: 0 })));
        this.stopChannel(ch);
      }, 200);
      return;
    }
    // Something to watch while it works.
    const steps = ["Read src/routes/users.ts (212 lines)", "Grep \"rateLimit\" in src/ (7 matches)", "Update src/middleware/limit.ts", "Bash npm test -- limit (12 passed)", "Read docs/api.md"];
    let i = 0;
    const timer = setInterval(() => {
      if (t.kind === "server") {
        this.core.output(t.address, `${C.dim}${new Date().toLocaleTimeString()}${C.reset} ${C.blue}[vite]${C.reset} page reload ${C.dim}src/App.tsx${C.reset}\r\n`);
      } else if (t.kind === "agent" && t.status?.state === "working") {
        this.core.output(t.address, `${C.green}⏺${C.reset} ${steps[i++ % steps.length]}\r\n`);
      }
    }, 2200);
    this.timers.set(ch, timer);
  }

  private input(ch: number, bytes: Uint8Array): void {
    const a = this.attached.get(ch);
    const t = a ? this.core.find(a) : undefined;
    if (!t) return;
    const text = dec.decode(bytes);
    const core = this.core;
    if (t.kind === "shell") {
      for (const c of text) {
        if (c === "\x04" && !t.line) { core.output(t.address, "exit\r\n"); core.finish(t.address, 0); return; }
        if (c === "\x03") { t.line = ""; core.output(t.address, `^C\r\n${shellPrompt(t.cwd)}`); continue; }
        if (c === "\r") {
          const line = (t.line ?? "").trim();
          t.line = "";
          core.output(t.address, "\r\n");
          const exit = /^exit(?:\s+(\d+))?$/.exec(line);
          if (exit) { core.finish(t.address, Number(exit[1] ?? 0)); return; }
          if (line) core.output(t.address, line === "ls" ? "README.md  package.json  src  test\r\n" : `${line.split(" ")[0]}: demo shell only knows ls and exit\r\n`);
          core.output(t.address, shellPrompt(t.cwd));
          continue;
        }
        if (c === "\x7f") { if (t.line) { t.line = t.line.slice(0, -1); core.output(t.address, "\b \b"); } continue; }
        if (c >= " ") { t.line = (t.line ?? "") + c; core.output(t.address, c); }
      }
      return;
    }
    if (t.kind === "agent" && t.status?.state === "blocked") {
      const answer = text.replace(/\r$/, "").trim().toLowerCase();
      if (["y", "1", "yes", "continue"].includes(answer)) {
        core.output(t.address, `\r\n${C.green}⏺${C.reset} Update(src/middleware/limit.ts)\r\n  ⎿  Updated with 1 addition and 1 removal\r\n\r\n`);
        core.setStatus(t.address, "working", { title: "Rate-limit the users API" });
        setTimeout(() => {
          core.output(t.address, `${C.green}⏺${C.reset} The limit now reads LIMIT from the environment (default 50).\r\n\r\n${C.gray}>${C.reset} `);
          core.setStatus(t.address, "idle", { turn: t.turn + 1 });
        }, 6000);
        return;
      }
      if (["n", "2", "3", "no", "\x1b"].includes(answer)) {
        core.output(t.address, `\r\n${C.yellow}  ⎿  Not applied. What should Claude do instead?${C.reset}\r\n\r\n${C.gray}>${C.reset} `);
        core.setStatus(t.address, "idle", { turn: t.turn + 1, title: "Waiting for instructions" });
        return;
      }
    }
    // Echo, as a line editor would.
    core.output(t.address, text.replace(/\r/g, "\r\n").replace(/\x03/g, "^C\r\n").replace(/\x7f/g, "\b \b"));
  }
}
