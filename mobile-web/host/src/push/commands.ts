import { CMD, DONE, body, parseDone, titleFor } from "@herdr/agent-model/notify.js";
import { readLayout, type EventLines } from "../../../app/src/core";
import type { State, StateFile } from "../state.ts";
import type { Notifier, NotifierCore } from "./notifier.ts";

export interface CommandWatcherOptions {
  core: NotifierCore;
  notifier: Pick<Notifier, "deliver" | "atComputer" | "keyOf">;
  state: State;
  machineName: () => string;
  /** How long a new `notify.done` waits for its `notify.cmd` label to arrive (default 250 ms). */
  settleMs?: number;
  log?: (line: string) => void;
}

interface Data {
  /** The first snapshot has been recorded. */
  seeded: boolean;
  /** `<machine>/<address>` -> the last `notify.done` sequence seen (and so pushed). */
  terminals: Record<string, string>;
}

/**
 * Pushes "Command finished" when a watched local terminal gets a new `notify.done` (design D7).
 * Events are ordered, so a label the desktop clears right after it was set is still seen.
 * The sequence is saved before the push goes out: one push per value, also across a restart.
 */
export class CommandWatcher {
  private file: StateFile<Data>;
  private off: (() => void) | undefined;
  private stopped = false;
  /** The last non-empty `notify.cmd` per terminal: the desktop may clear it before the push is built. */
  private cmds = new Map<string, string>();
  private timers = new Set<ReturnType<typeof setTimeout>>();

  constructor(private o: CommandWatcherOptions) {
    this.file = o.state.file<Data>("data-commands.json", {
      default: () => ({ seeded: false, terminals: {} }),
      validate: (raw) => {
        const r = raw as any;
        if (!r || typeof r !== "object") throw new Error("expected {seeded, terminals}");
        const terminals: Record<string, string> = {};
        for (const [k, v] of Object.entries(r.terminals ?? {})) if (typeof v === "string") terminals[k] = v;
        return { seeded: r.seeded === true, terminals };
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
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  private load(): Data {
    try { return this.file.load(); } catch (e) { this.o.log?.(`push: data-commands.json unreadable (${(e as Error).message}); starting empty in memory`); return { seeded: false, terminals: {} }; }
  }

  private sync(lines: EventLines, snapshot: boolean): void {
    if (this.stopped) return;
    const data = this.load();
    let dirty = false;
    const due: { key: string; address: string; seq: string; status: string }[] = [];
    const present = new Set<string>();
    for (const t of lines.all()) {
      if (t.address.includes("/")) continue; // another machine's terminal: its own host pushes
      const key = this.o.notifier.keyOf(t.address);
      present.add(key);
      const cmd = t.labels?.[CMD];
      if (typeof cmd === "string" && cmd) this.cmds.set(key, cmd);
      const done = parseDone(t.labels?.[DONE]);
      if (!done) continue;
      if (data.terminals[key] === done.seq) continue;
      data.terminals[key] = done.seq;
      dirty = true;
      if (data.seeded) due.push({ key, address: t.address, seq: done.seq, status: done.status });
    }
    if (snapshot) {
      // Values already on the terminals when the host first looks are not news.
      if (!data.seeded) { data.seeded = true; dirty = true; }
      for (const key of Object.keys(data.terminals)) if (!present.has(key)) { delete data.terminals[key]; dirty = true; }
      for (const key of [...this.cmds.keys()]) if (!present.has(key)) this.cmds.delete(key);
    }
    if (dirty) this.file.save(data); // before sending: at most one push per value, even across a crash
    for (const d of due) this.later(() => void this.fire(d), this.o.settleMs ?? 250);
  }

  private later(fn: () => void, ms: number): void {
    const t = setTimeout(() => { this.timers.delete(t); fn(); }, ms);
    this.timers.add(t);
  }

  private async fire(d: { key: string; address: string; seq: string; status: string }): Promise<void> {
    if (this.stopped) return;
    const wait = await this.o.notifier.atComputer();
    if (this.stopped) return;
    if (wait > 0) { this.later(() => void this.fire(d), wait); return; }
    const machine = this.o.machineName();
    const u = `/#/t/${encodeURIComponent(machine)}/${encodeURIComponent(d.address)}`;
    const tag = `cmd/${machine}/${d.address}/${d.seq}`;
    const text = body(this.cmds.get(d.key) ?? "", d.status);
    let title: Promise<string> | undefined;
    await this.o.notifier.deliver("command-done", async (prefs, n) => {
      if (prefs.hideText) return { t: "A command finished", b: "", u, tag, n };
      return { t: await (title ??= this.title(d.address)), b: text, u, tag, n };
    }, "normal", `${d.key} (command)`);
  }

  /** `<space>|<tab>`, or `herdr|tN` for a terminal outside any space. */
  private async title(address: string): Promise<string> {
    let spaces: { name: string; tabs: { id: string; name: string }[] }[] = [];
    let panes: { terminal: string; tab: string }[] = [];
    try {
      const layout = await readLayout(this.o.core, null);
      spaces = layout.spaces;
      panes = layout.spaces.flatMap((s) => s.tabs.flatMap((t) => t.terminals.map((terminal) => ({ terminal, tab: t.id }))));
    } catch { /* no layout: the fallback title */ }
    return titleFor(address, panes, spaces);
  }
}
