/**
 * The asks follower (design D4): for every machine whose viewer daemon is up, one `GET /api/asks/events`
 * stream, kept open while the host runs. It knows each session's open asks (a question, a plan, a permission
 * prompt; an elicitation is not shown on the phone) and tells the conversation tracker when they change.
 *
 * A new follower first gets every open ask, so a reconnect refreshes the map: what the daemon no longer lists
 * disappears a moment after (`settleMs`), what it lists stays without a flicker. A stream that ends or fails
 * runs `--ensure` again (the daemon may have restarted on a new port) and reconnects after a delay.
 */
import type { AskFact, AskChoice } from "./facts.ts";
import type { MdpClient } from "./client.ts";
import type { LinkInfo, MdpLinks } from "./link.ts";
import { sseReader } from "./sse.ts";

export const ASK_KINDS = ["question", "plan", "permission"] as const;
const DEFAULT_PERMISSION_CHOICES: AskChoice[] = [{ id: "allow_once", label: "Allow once" }, { id: "deny", label: "Deny and interrupt" }];
const RECONNECT_MS = [1_000, 2_000, 5_000, 15_000];
export const PLAN_SUMMARY = "Plan ready for review";

interface Entry { fact: AskFact; openedAt: number; stale: boolean }
interface Follow { gen: number; open: Map<string, Map<string, Entry>>; abort?: AbortController; failures: number; timer?: ReturnType<typeof setTimeout>; settle?: ReturnType<typeof setTimeout> }

const label = (o: unknown): string => (typeof o === "string" ? o : typeof (o as any)?.label === "string" ? (o as any).label : "");

/**
 * The one-tap choices of an ask: a single question with a single-select list of options (an answer is its label),
 * and a permission prompt (the payload's own choices, else allow once / deny and interrupt). Nothing for a plan, a
 * multi-select or multi-question ask, or one that cannot be answered remotely.
 */
export function choicesOf(kind: string, payload: unknown, answerable: boolean): { choices?: AskChoice[]; question?: string } {
  if (!answerable) return {};
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, any>;
  if (kind === "question") {
    const qs = Array.isArray(p.questions) ? p.questions : [];
    const q = qs[0];
    if (qs.length !== 1 || !q || q.multiSelect === true || typeof q.question !== "string") return {};
    const options = (Array.isArray(q.options) ? q.options : []).map(label).filter(Boolean);
    return options.length ? { choices: options.map((l: string) => ({ id: l, label: l })), question: q.question } : {};
  }
  if (kind === "permission") {
    const given = Array.isArray(p.choices) ? p.choices.filter((c: any) => typeof c?.id === "string" && typeof c?.label === "string").map((c: any) => ({ id: c.id, label: c.label })) : [];
    return { choices: given.length ? given : DEFAULT_PERMISSION_CHOICES.map((c) => ({ ...c })) };
  }
  return {};
}

export interface FollowerOptions {
  links: MdpLinks;
  client: MdpClient;
  /** A machine's asks changed. */
  onChange: (machine: string) => void;
  settleMs?: number;
  log?: (line: string) => void;
}

export class AsksFollower {
  private follows = new Map<string, Follow>();
  private off: () => void;
  private stopped = false;

  constructor(private o: FollowerOptions) {
    this.off = o.links.onChange((machine, info) => this.linkChanged(machine, info));
    for (const m of o.links.machines()) this.linkChanged(m, o.links.get(m));
  }

  /** The open asks of a session on a machine, oldest first. */
  openFor(machine: string, session: string): AskFact[] {
    const m = this.follows.get(machine)?.open.get(session);
    return m ? [...m.values()].sort((a, b) => a.openedAt - b.openedAt).map((e) => e.fact) : [];
  }

  stop(): void {
    this.stopped = true;
    this.off();
    for (const f of this.follows.values()) { f.abort?.abort(); clearTimeout(f.timer); clearTimeout(f.settle); }
    this.follows.clear();
  }

  private linkChanged(machine: string, info: LinkInfo): void {
    if (this.stopped) return;
    const f: Follow = this.follows.get(machine) ?? { gen: 0, open: new Map(), failures: 0 };
    this.follows.set(machine, f);
    f.gen++;
    f.abort?.abort();
    clearTimeout(f.timer);
    clearTimeout(f.settle);
    if (info.state !== "up") {
      // The daemon is gone: its asks are unknown, so none are shown.
      if (f.open.size) { f.open.clear(); this.o.onChange(machine); }
      return;
    }
    void this.follow(machine, f, f.gen);
  }

  private async follow(machine: string, f: Follow, gen: number): Promise<void> {
    while (!this.stopped && f.gen === gen) {
      const ac = new AbortController();
      f.abort = ac;
      try {
        const res = await this.o.client.request(machine, { method: "GET", path: "/api/asks/events", headers: { accept: "text/event-stream" } }, ac.signal);
        if (res.status !== 200) { res.body.resume(); throw new Error(`asks stream: ${res.status}`); }
        f.failures = 0;
        for (const m of f.open.values()) for (const e of m.values()) e.stale = true;
        clearTimeout(f.settle);
        f.settle = setTimeout(() => this.dropStale(machine, f, gen), this.o.settleMs ?? 500);
        f.settle.unref?.();
        const read = sseReader((event, data) => { if (f.gen === gen) this.onEvent(machine, f, gen, event, data); });
        await new Promise<void>((resolve) => {
          res.body.on("data", read);
          res.body.on("end", resolve);
          res.body.on("error", resolve);
          res.body.on("close", resolve);
          ac.signal.addEventListener("abort", () => { res.body.destroy(); resolve(); }, { once: true });
        });
      } catch (e) {
        if (!ac.signal.aborted) this.o.log?.(`mdp: ${machine}: asks stream: ${(e as Error).message}`);
      }
      if (this.stopped || f.gen !== gen) return;
      // Ended on its own: the daemon may have restarted. Discovery says (a change of state starts a new follow).
      await this.o.links.refresh(machine);
      if (this.stopped || f.gen !== gen) return;
      const wait = RECONNECT_MS[Math.min(f.failures++, RECONNECT_MS.length - 1)]!;
      await new Promise<void>((resolve) => { f.timer = setTimeout(resolve, wait); f.timer.unref?.(); });
    }
  }

  private dropStale(machine: string, f: Follow, gen: number): void {
    if (f.gen !== gen) return;
    let changed = false;
    for (const [sid, m] of f.open) {
      for (const [id, e] of m) if (e.stale) { m.delete(id); changed = true; }
      if (!m.size) f.open.delete(sid);
    }
    if (changed) this.o.onChange(machine);
  }

  private onEvent(machine: string, f: Follow, gen: number, event: string, data: any): void {
    if (event === "ask") {
      const sid = data?.session;
      const a = data?.ask;
      if (typeof sid !== "string" || !a || typeof a.id !== "string" || !(ASK_KINDS as readonly string[]).includes(a.kind)) return;
      const m = f.open.get(sid) ?? new Map<string, Entry>();
      f.open.set(sid, m);
      const had = m.get(a.id);
      const answerable = a.answerable === true;
      const fact: AskFact = { id: a.id, kind: a.kind, answerable, summary: a.kind === "plan" ? PLAN_SUMMARY : String(a.summary ?? "") };
      if (had) { had.stale = false; if (had.fact.summary === fact.summary && had.fact.answerable === answerable) return; fact.choices = had.fact.choices; if (had.fact.question) fact.question = had.fact.question; }
      m.set(a.id, { fact, openedAt: typeof a.openedAt === "number" ? a.openedAt : Date.now(), stale: false });
      this.o.onChange(machine);
      if (!had?.fact.choices && (a.kind === "question" || a.kind === "permission") && answerable) void this.detail(machine, f, gen, sid, a.id, a.kind);
    } else if (event === "ask-done") {
      const m = f.open.get(data?.session);
      if (m?.delete(data?.id)) { if (!m.size) f.open.delete(data.session); this.o.onChange(machine); }
    }
  }

  /** The summary does not carry the options; the session index does (the payload of each open ask). */
  private async detail(machine: string, f: Follow, gen: number, sid: string, id: string, kind: string): Promise<void> {
    try {
      const res = await this.o.client.request(machine, { method: "GET", path: `/api/s/${encodeURIComponent(sid)}/index`, headers: { accept: "application/json" } });
      const chunks: Buffer[] = [];
      for await (const c of res.body) chunks.push(c as Buffer);
      if (res.status !== 200) return;
      const ask = (JSON.parse(Buffer.concat(chunks).toString("utf8"))?.asks ?? []).find((x: any) => x?.id === id);
      const entry = f.open.get(sid)?.get(id);
      if (!ask || !entry || f.gen !== gen) return;
      const { choices, question } = choicesOf(kind, ask.payload, entry.fact.answerable);
      if (!choices) return;
      entry.fact = { ...entry.fact, choices, ...(question ? { question } : {}) };
      this.o.onChange(machine);
    } catch (e) {
      this.o.log?.(`mdp: ${machine}: ask ${id}: ${(e as Error).message}`);
    }
  }
}
