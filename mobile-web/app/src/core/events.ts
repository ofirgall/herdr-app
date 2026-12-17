/** The event stream of `events.subscribe`, applied to a list of terminals (port of `hc::EventLines`). */

/** A core terminal record, as `terminal.list` and the events carry it. Unknown fields pass through. */
export interface TerminalRecord {
  address: string;
  /** `live` or `finished`. */
  state?: string;
  title?: string;
  labels?: Record<string, string>;
  /** The agent's status report: `{state, app?, ...}` (older cores: a plain word). */
  status?: any;
  status_ms?: number;
  /** When the status word last changed, ms (inferred; kept apart from the core's raw `status_ms`). */
  agent_since?: number;
  turn?: number;
  cols?: number;
  rows?: number;
  pid?: number | null;
  parent?: string | null;
  cwd?: string;
  argv?: string[];
  /** The agent conversation this terminal runs; absent when unknown. */
  session?: { agent: string; id: string };
  foreground?: { pid?: number; name?: string; argv?: string[]; cwd?: string };
  [k: string]: any;
}

/** What a push changed. */
export interface Pushed {
  /** A layout document changed, or events were missed: read them again. */
  docs: boolean;
  /** The names of the documents that changed, as the events named them. */
  docNames: string[];
  /** With `docs`: some change is not named (events were missed, or an event had no name), so any document may have changed. */
  docsUnnamed: boolean;
  terminals: boolean;
}

const dec = new TextDecoder();

export const AGENT_SINCE = "agent_since";

const u64 = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined;

/** The word of a status report: `state` of the object, or the report itself when it is a string. */
export function statusWord(report: any): string | null {
  if (report && typeof report === "object" && "state" in report) return typeof report.state === "string" ? report.state : null;
  return typeof report === "string" ? report : null;
}

/** When the agent entered its current status, ms: `agent_since`, else the core's `status_ms`; undefined if unknown. */
export function agentSince(record: any): number | undefined {
  const ms = u64(record?.[AGENT_SINCE]) ?? u64(record?.status_ms);
  return ms && ms > 0 ? ms : undefined;
}

export interface EventLinesOptions {
  /** Clock for inferred status times; tests inject one. */
  now?: () => number;
}

/** Event streams are lines; DATA frame boundaries can fall anywhere in a line. */
export class EventLines {
  private pending = new Uint8Array(0);
  /** The last event applied: older ones were in the snapshot. */
  private seq = 0;
  private terminals: TerminalRecord[] = [];
  /** Highest `herdr.seen` per terminal among label changes since the last `takeSeen`. */
  private seen = new Map<string, number>();
  /** A fresh snapshot replaced the terminals since the last `takeSeen`. */
  private resynced = false;
  private now: () => number;

  /** `snapshot`: `events.subscribe`'s reply (`seq`, `terminals`). Without one the list starts empty. */
  constructor(snapshot?: any, options: EventLinesOptions = {}) {
    this.now = options.now ?? Date.now;
    if (snapshot !== undefined) {
      this.seq = u64(snapshot?.seq) ?? 0;
      this.terminals = Array.isArray(snapshot?.terminals) ? snapshot.terminals.map((t: any) => ({ ...t })) : [];
      this.resynced = true;
    }
  }

  /** The `herdr.seen` values that went by, and whether a snapshot replaced everything (can't tell then). */
  takeSeen(): { seen: Map<string, number>; resynced: boolean } {
    const out = { seen: this.seen, resynced: this.resynced };
    this.seen = new Map();
    this.resynced = false;
    return out;
  }

  /** Every terminal the stream describes, in its order. A new array each time a change was applied. */
  all(): readonly TerminalRecord[] {
    return this.terminals;
  }

  /** The live terminals, as `terminal.list` puts them. */
  live(): TerminalRecord[] {
    return this.terminals.filter((t) => t.state === "live");
  }

  /**
   * `live()` with parent references as addresses this core uses: a parent
   * "<core id or name>/tN" becomes "tN"; one naming a known machine becomes
   * "<machine name>/tN". `machines`: `{machines:[{name,id,host}]}` (optional).
   */
  liveFor(hello: any, machines: any = {}): TerminalRecord[] {
    const known: any[] = Array.isArray(machines?.machines) ? machines.machines : [];
    return this.live().map((t) => {
      if (typeof t.parent !== "string") return t;
      const slash = t.parent.indexOf("/");
      if (slash < 0) return t;
      const prefix = t.parent.slice(0, slash);
      const id = t.parent.slice(slash + 1);
      if ([hello?.core?.id, hello?.core?.name].includes(prefix)) return { ...t, parent: id };
      let machine = known.find((m) => m.name === prefix || m.id === prefix);
      if (!machine) {
        const byHost = known.filter((m) => m.host === prefix);
        if (byHost.length === 1) machine = byHost[0];
      }
      return typeof machine?.name === "string" ? { ...t, parent: `${machine.name}/${id}` } : t;
    });
  }

  /** Feed one DATA frame's bytes. */
  push(bytes: Uint8Array): Pushed {
    const joined = new Uint8Array(this.pending.length + bytes.length);
    joined.set(this.pending, 0);
    joined.set(bytes, this.pending.length);
    this.pending = joined;
    const pushed: Pushed = { docs: false, docNames: [], docsUnnamed: false, terminals: false };
    let consumed = 0;
    const lines: any[] = [];
    for (let i = 0; i < this.pending.length; i++) {
      if (this.pending[i] !== 10) continue;
      let line: any = null;
      try { line = JSON.parse(dec.decode(this.pending.subarray(consumed, i))); } catch { /* not a line we know */ }
      lines.push(line);
      consumed = i + 1;
    }
    this.pending = this.pending.slice(consumed);
    for (const line of lines) {
      const p = line?.params ?? {};
      const method = line?.method;
      if (method === "missed") {
        this.terminals = Array.isArray(p.terminals) ? p.terminals.map((t: any) => ({ ...t })) : [];
        this.seq = u64(p.seq) ?? this.seq;
        this.resynced = true;
        pushed.docs = true;
        pushed.docsUnnamed = true;
        pushed.terminals = true;
      } else if (method === "event" && (u64(p.seq) === undefined || p.seq > this.seq)) {
        this.seq = u64(p.seq) ?? this.seq;
        if (p.type === "doc") {
          pushed.docs = true;
          const name = p.data?.name ?? p.name;
          if (typeof name === "string" && name) pushed.docNames.push(name); else pushed.docsUnnamed = true;
        } else pushed.terminals = this.apply(p) || pushed.terminals;
      }
    }
    return pushed;
  }

  private noteSeen(address: unknown, labels: any): void {
    const raw = labels?.["herdr.seen"];
    if (typeof address !== "string" || typeof raw !== "string" || !/^\d+$/.test(raw)) return;
    this.seen.set(address, Math.max(this.seen.get(address) ?? 0, Number(raw)));
  }

  /** One event's change to the terminal it names. Returns whether anything changed. */
  apply(p: any): boolean {
    const kind: string = typeof p?.type === "string" ? p.type : "";
    const address = p?.terminal;
    const data = p?.data ?? null;
    if (kind === "created" || kind === "restarted" || kind === "labels") this.noteSeen(address, data?.labels);
    const at = this.terminals.findIndex((t) => t.address === address);
    const whole = kind === "created" || kind === "restarted" ? data : kind === "labels" ? data?.record : undefined;
    if (whole !== undefined && whole !== null) {
      const record: TerminalRecord = { ...whole };
      const next = this.terminals.slice();
      if (at >= 0) {
        const prev = this.terminals[at];
        if (kind === "labels" && statusWord(prev.status) === statusWord(record.status)) {
          const since = agentSince(prev);
          if (since !== undefined) record[AGENT_SINCE] = since;
        }
        next[at] = record;
      } else next.push(record);
      this.terminals = next;
      return true;
    }
    if (at < 0) return false;
    const next = this.terminals.slice();
    if (kind === "removed") {
      next.splice(at, 1);
      this.terminals = next;
      return true;
    }
    const t: TerminalRecord = { ...next[at] };
    const set = (keys: string[]) => keys.forEach((k) => { t[k] = data?.[k] ?? null; });
    switch (kind) {
      case "finished":
      case "lost":
        set(["reason", "exit_code", "signal", "finished_ms"]);
        t.state = kind === "lost" ? "live" : "finished";
        if (kind === "lost") t.pid = null;
        delete t.foreground;
        break;
      case "status": {
        const changed = statusWord(t.status) !== statusWord(data?.status);
        const ms = u64(data?.status_ms);
        if (ms) t[AGENT_SINCE] = ms;
        else if (changed) t[AGENT_SINCE] = this.now();
        for (const k of ["status", "records", "reported"]) t[k] = data?.[k] ?? null;
        break;
      }
      case "turn": set(["turn"]); break;
      case "title": set(["title"]); break;
      case "labels": set(["labels"]); break;
      case "keep": set(["keep"]); break;
      case "size": set(["cols", "rows"]); break;
      case "foreground": t.foreground = data; break;
      case "session":
        if (data?.session) t.session = data.session;
        else delete t.session;
        break;
      default: return false;
    }
    next[at] = t;
    this.terminals = next;
    return true;
  }
}
