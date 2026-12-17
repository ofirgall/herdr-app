import { basename } from "node:path";
import { cwdOf, groupOf, isAgent, programOf, readLayout, locate, statusWord, type EventLines, type TerminalRecord } from "../../../app/src/core";
import type { CoreEvent } from "../core-link.ts";
import type { State, StateFile } from "../state.ts";
import type { PushPayload, Sender, Urgency } from "./send.ts";
import type { PushStore, Prefs } from "./store.ts";

/** The part of CoreLink the notifier uses (tests pass a scripted stand-in). */
export interface NotifierCore {
  readonly lines: EventLines | null;
  readonly hello?: any;
  onEvents(listener: (e: CoreEvent) => void): () => void;
  call<T = any>(method: string, params?: unknown, timeoutMs?: number): Promise<T>;
}

export interface NotifierOptions {
  core: NotifierCore;
  store: PushStore;
  sender: Pick<Sender, "sendToDevice">;
  state: State;
  /** Grace period before a push, read at each use (settings.json may change). */
  graceMs: () => number;
  /** This computer's name: the machine of local terminals (those without a `name/` prefix). */
  machineName: () => string;
  /**
   * How long nobody must have used this computer before a push goes out (ms, read at each use;
   * 0: always send). While someone is at the computer a due push waits and is checked again.
   */
  awayMs?: () => number;
  /** This computer's input idle time in ms, or null when unknown (then pushes go out as usual). */
  idleMs?: () => Promise<number | null>;
  /**
   * What the viewer module knows of an agent (by core address): whether its conversation is available, and its oldest
   * open ask. Absent (no viewer module) or undefined: the agent opens its Terminal screen and the body is its last line.
   */
  conversation?: (address: string) => { conversation: { available: boolean }; ask?: { id: string; summary: string } } | undefined;
  log?: (line: string) => void;
}

/** What is saved per terminal (key `<machine>/<address>`, also the tag). */
interface Saved {
  /** Counts the needs-you episodes of this terminal. */
  episode: number;
  /** The word was blocked/error at the last look. */
  waiting: boolean;
  /** The episode a needs-you push went out for (0: none). */
  pushedEpisode: number;
  /** The turn a finished push went out for (-1: none). */
  pushedTurn: number;
  touchedAt: number;
}

interface Mem {
  waiting: boolean;
  turn: number;
  needsTimer?: ReturnType<typeof setTimeout>;
  needsEpisode?: number;
  finishedTimer?: ReturnType<typeof setTimeout>;
}

interface Data { terminals: Record<string, Saved> }

const KEEP_MS = 7 * 24 * 3600 * 1000;
const BODY_MAX = 120;

/** The kinds of push, each with the preference that turns it on. */
export type PushKind = "needs-you" | "finished" | "command-done" | "ez-job";
const KIND_PREF = { "needs-you": "needsYou", finished: "finished", "command-done": "commandDone", "ez-job": "ezJobs" } as const satisfies Record<PushKind, keyof Prefs>;

const isWaiting = (word: string | null) => word === "blocked" || word === "error";

export function truncate(s: string, max = BODY_MAX): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : t.slice(0, max - 1).trimEnd() + "…";
}

/**
 * Watches the core's terminals and pushes when an agent needs the person (blocked or
 * error for the grace period) or finished a turn nobody has seen (design D7).
 */
export class Notifier {
  private file: StateFile<Data>;
  private mem = new Map<string, Mem>();
  private off: (() => void) | undefined;
  private stopped = false;

  constructor(private o: NotifierOptions) {
    this.file = o.state.file<Data>("notifier.json", {
      default: () => ({ terminals: {} }),
      validate: (raw) => {
        const t = (raw as any)?.terminals;
        if (!t || typeof t !== "object") throw new Error("expected {terminals}");
        return { terminals: t };
      },
    });
  }

  start(): void {
    this.off = this.o.core.onEvents((e) => this.sync(e.lines, e.type === "snapshot"));
    if (this.o.core.lines) this.sync(this.o.core.lines, true);
  }

  stop(): void {
    this.stopped = true;
    this.off?.();
    for (const m of this.mem.values()) { clearTimeout(m.needsTimer); clearTimeout(m.finishedTimer); }
    this.mem.clear();
  }

  /** `machine/tN` for a core address: remote ones carry their machine as a prefix. */
  keyOf(address: string): string {
    return address.includes("/") ? address : `${this.o.machineName()}/${address}`;
  }

  /** Agents waiting for this device, as the badge counts them. */
  badgeFor(prefs: Prefs, lines: EventLines | null = this.o.core.lines): number {
    let n = 0;
    for (const t of lines?.live() ?? []) {
      if (!isAgent(t)) continue;
      const g = groupOf(t);
      if (g === "needs-you" || (g === "done" && prefs.finished)) n++;
    }
    return n;
  }

  private load(): Data {
    try { return this.file.load(); } catch (e) { this.o.log?.(`push: notifier.json unreadable (${(e as Error).message}); starting empty in memory`); return { terminals: {} }; }
  }

  private sync(lines: EventLines, snapshot: boolean): void {
    if (this.stopped) return;
    const data = this.load();
    let dirty = false;
    const now = Date.now();
    const present = new Set<string>();
    const everything = new Set<string>();
    for (const t of lines.all()) everything.add(this.keyOf(t.address));
    for (const t of lines.live()) {
      if (!isAgent(t)) continue;
      const key = this.keyOf(t.address);
      present.add(key);
      if (this.observe(key, t, data)) dirty = true;
    }
    for (const [key, m] of [...this.mem]) {
      if (present.has(key)) continue;
      clearTimeout(m.needsTimer);
      clearTimeout(m.finishedTimer);
      this.mem.delete(key);
    }
    for (const [key, s] of Object.entries(data.terminals)) {
      // A terminal the core no longer lists is gone for good; after a reconnect it may just not be listed yet.
      const gone = !snapshot && !everything.has(key) && !this.mem.has(key);
      if (gone || now - s.touchedAt > KEEP_MS) { delete data.terminals[key]; dirty = true; }
    }
    if (dirty) this.file.save(data);
  }

  /** Updates one terminal's state and timers. Returns whether `data` changed. */
  private observe(key: string, t: TerminalRecord, data: Data): boolean {
    const waiting = isWaiting(statusWord(t.status));
    const turn = typeof t.turn === "number" ? t.turn : 0;
    const before = JSON.stringify(data.terminals[key]);
    const p: Saved = data.terminals[key] ?? { episode: 0, waiting: false, pushedEpisode: 0, pushedTurn: -1, touchedAt: 0 };
    const m = this.mem.get(key);
    const prevWaiting = m ? m.waiting : p.waiting;
    // A new terminal under an old address starts its turns over.
    if (p.pushedTurn > turn) p.pushedTurn = -1;
    const next: Mem = m ?? { waiting, turn };
    if (waiting) {
      if (!prevWaiting) p.episode++;
      if (p.pushedEpisode !== p.episode && next.needsEpisode !== p.episode) {
        clearTimeout(next.needsTimer);
        const ep = p.episode;
        next.needsEpisode = ep;
        next.needsTimer = setTimeout(() => void this.fireNeedsYou(key, t.address, ep), this.o.graceMs());
      }
    } else {
      clearTimeout(next.needsTimer);
      next.needsTimer = undefined;
      next.needsEpisode = undefined;
      if (m && turn > m.turn) {
        clearTimeout(next.finishedTimer);
        next.finishedTimer = setTimeout(() => void this.fireFinished(key, t.address), this.o.graceMs());
      }
    }
    next.waiting = waiting;
    next.turn = turn;
    this.mem.set(key, next);
    p.waiting = waiting;
    const interesting = p.episode > 0 || p.pushedTurn >= 0;
    if (interesting) {
      p.touchedAt = Date.now();
      data.terminals[key] = p;
      return JSON.stringify(p) !== before;
    }
    return false;
  }

  private current(address: string): TerminalRecord | undefined {
    const t = this.o.core.lines?.live().find((x) => x.address === address);
    return t && isAgent(t) ? t : undefined;
  }

  private async fireNeedsYou(key: string, address: string, episode: number): Promise<void> {
    const m = this.mem.get(key);
    if (this.stopped || !m || m.needsEpisode !== episode) return;
    m.needsTimer = undefined;
    const t = this.current(address);
    if (!t || !isWaiting(statusWord(t.status))) return; // answered
    const wait = await this.atComputer();
    if (wait > 0) {
      if (this.stopped || m.needsEpisode !== episode) return;
      m.needsTimer = setTimeout(() => void this.fireNeedsYou(key, address, episode), wait);
      return;
    }
    if (this.stopped || m.needsEpisode !== episode || m.needsTimer) return;
    const data = this.load();
    const p = data.terminals[key];
    if (!p || p.episode !== episode || p.pushedEpisode === episode) return;
    p.pushedEpisode = episode;
    p.touchedAt = Date.now();
    this.file.save(data); // before sending: at most one push per episode, even across a crash
    await this.deliverAgent("needs-you", key, t);
  }

  private async fireFinished(key: string, address: string): Promise<void> {
    const m = this.mem.get(key);
    if (this.stopped || !m) return;
    m.finishedTimer = undefined;
    const t = this.current(address);
    // "done": not blocked, not working, and the turn is above herdr.seen (a missing label is unseen).
    if (!t || groupOf(t) !== "done") return;
    const wait = await this.atComputer();
    if (wait > 0) {
      if (this.stopped || m.finishedTimer) return;
      m.finishedTimer = setTimeout(() => void this.fireFinished(key, address), wait);
      return;
    }
    if (this.stopped || m.finishedTimer) return;
    const turn = typeof t.turn === "number" ? t.turn : 0;
    const data = this.load();
    const p = data.terminals[key] ?? { episode: 0, waiting: false, pushedEpisode: 0, pushedTurn: -1, touchedAt: 0 };
    if (p.pushedTurn >= turn) return;
    p.pushedTurn = turn;
    p.touchedAt = Date.now();
    data.terminals[key] = p;
    this.file.save(data);
    await this.deliverAgent("finished", key, t);
  }

  /**
   * 0 when a push may go out now. Otherwise someone used this computer less than `awayMs` ago:
   * the ms until it would count as away (at least 1 s), when the push is looked at again.
   */
  async atComputer(): Promise<number> {
    const away = this.o.awayMs?.() ?? 0;
    if (!(away > 0) || !this.o.idleMs) return 0;
    let idle: number | null = null;
    try { idle = await this.o.idleMs(); } catch { idle = null; }
    if (idle === null || idle >= away) return 0;
    return Math.max(1000, away - idle);
  }

  private async place(t: TerminalRecord): Promise<string> {
    const slash = t.address.indexOf("/");
    try {
      const layout = await readLayout(this.o.core, slash > 0 ? t.address.slice(0, slash) : null);
      const hit = locate(layout, t.address.slice(slash + 1));
      if (hit?.space.name) return hit.space.name;
    } catch { /* no layout: use the folder */ }
    const cwd = cwdOf(t);
    return cwd ? basename(cwd.replace(/[/\\]+$/, "")) || cwd : "";
  }

  /** The payload for one device (its hide-text choice and badge). */
  private payload(kind: "needs-you" | "finished", key: string, t: TerminalRecord, place: string, prefs: Prefs, n: number): PushPayload {
    const verb = kind === "needs-you" ? "needs you" : "finished";
    // A Claude agent with a conversation opens on it (with the open ask's form for a question); any other on its terminal.
    const info = this.o.conversation?.(t.address);
    const where = `${encodeURIComponent(this.o.machineName())}/${encodeURIComponent(t.address)}`;
    const ask = kind === "needs-you" ? info?.ask : undefined;
    const u = info?.conversation.available ? `/#/c/${where}${ask ? `?ask=${encodeURIComponent(ask.id)}` : ""}` : `/#/t/${where}`;
    if (prefs.hideText) return { t: kind === "needs-you" ? "An agent needs you" : "An agent finished", b: "", u, tag: key, n };
    const program = programOf(t) || "agent";
    const message = typeof t.status?.message === "string" ? t.status.message : "";
    return {
      t: `${program}${place ? ` · ${place}` : ""} ${verb}`,
      b: truncate(ask?.summary || message || t.title || ""),
      u,
      tag: key,
      n,
    };
  }

  private async deliverAgent(kind: "needs-you" | "finished", key: string, t: TerminalRecord): Promise<void> {
    let place: Promise<string> | undefined;
    await this.deliver(kind, async (prefs, n) => this.payload(kind, key, t, await (place ??= this.place(t)), prefs, n), kind === "needs-you" ? "high" : "normal", key);
  }

  /**
   * The one way a push goes out, for every kind: the devices that have the kind's preference on,
   * each with a payload built for its own prefs (hide-text) and badge. Never throws.
   * The caller has already waited out `atComputer()` and recorded that the push is due.
   */
  async deliver(kind: PushKind, build: (prefs: Prefs, badge: number) => PushPayload | Promise<PushPayload>, urgency: Urgency = "normal", what: string = kind): Promise<void> {
    try {
      const pref = KIND_PREF[kind];
      const targets = this.o.store.all().map((d) => ({ id: d.deviceId, prefs: this.o.store.prefs(d.deviceId) })).filter((d) => d.prefs[pref]);
      if (!targets.length) return;
      await Promise.all(targets.map(async (d) => this.o.sender.sendToDevice(d.id, await build(d.prefs, this.badgeFor(d.prefs)), urgency)));
    } catch (e) {
      this.o.log?.(`push: ${kind} for ${what} failed: ${(e as Error).message}`);
    }
  }
}
