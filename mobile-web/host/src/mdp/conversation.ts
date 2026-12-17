/**
 * Which agents have a conversation (design D2), and what each is asking. For every live agent terminal on
 * every machine: its Claude session (`sessionOf`), that machine's viewer link, and whether the daemon knows
 * the session (`GET /api/s/<id>/status`). The result goes to the hub as the agent's `conversation` and `asks`.
 *
 * It follows the core's terminal events (a label or session change recomputes at once), the links (a daemon
 * that comes or goes recomputes every agent of that machine) and the follower's asks; and while a Claude
 * session is not yet known to its daemon it asks again every 5 s (the mod pushes at the first turn).
 */
import { isAgent, type EventLines, type TerminalRecord } from "../../../app/src/core";
import type { CoreEvent } from "../core-link.ts";
import type { AsksFollower } from "./asks.ts";
import type { MdpClient } from "./client.ts";
import type { AgentFacts, AskFact, Conversation } from "./facts.ts";
import type { MdpLinks } from "./link.ts";
import { isClaude, sessionOf, whereIs, type Where } from "./session.ts";

export const POLL_MS = 5_000;

interface Entry {
  where: Where;
  claude: boolean;
  sid: string | null;
  /** The daemon's answer for this session: null until asked. */
  known: boolean | null;
  checking: boolean;
  /** When the daemon was last asked (ms). */
  checkedAt: number;
}

export interface ConversationDeps {
  core: { readonly lines: EventLines | null; onEvents(l: (e: CoreEvent) => void): () => void };
  thisMachine: string;
  links: MdpLinks;
  client: MdpClient;
  facts: AgentFacts;
  asks: () => AsksFollower | undefined;
  pollMs?: number;
  log?: (line: string) => void;
}

export class Conversations {
  /** Keyed by the core's address. */
  private entries = new Map<string, Entry>();
  private offs: (() => void)[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopped = false;

  constructor(private d: ConversationDeps) {}

  start(): void {
    this.offs.push(this.d.core.onEvents((e) => this.sync(e.lines.live())));
    this.offs.push(this.d.links.onChange((machine) => this.linkChanged(machine)));
    if (this.d.core.lines) this.sync(this.d.core.lines.live());
    this.timer = setInterval(() => this.poll(), this.d.pollMs ?? POLL_MS);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    for (const off of this.offs.splice(0)) off();
    clearInterval(this.timer);
  }

  /** The conversation of the terminal at a core address (what the hub says), with its oldest open ask. */
  of(address: string): { conversation: Conversation; ask?: AskFact } | undefined {
    const e = this.entries.get(address);
    if (!e) return undefined;
    const ask = this.asksOf(e)[0];
    return { conversation: this.conversationOf(e), ...(ask ? { ask } : {}) };
  }

  /** A machine's asks changed. */
  asksChanged(machine: string): void {
    for (const e of this.entries.values()) if (e.where.machine === machine) this.publish(e);
  }

  /** The agent at `address` has its own session id, as of the last core event (the proxy uses the record itself). */
  private sync(live: readonly TerminalRecord[]): void {
    if (this.stopped) return;
    const seen = new Set<string>();
    for (const t of live) {
      if (!isAgent(t)) continue;
      seen.add(t.address);
      const where = whereIs(t.address, this.d.thisMachine);
      const sid = sessionOf(t);
      let e = this.entries.get(t.address);
      if (!e) { e = { where, claude: false, sid: null, known: null, checking: false, checkedAt: 0 }; this.entries.set(t.address, e); }
      const claude = isClaude(t);
      if (e.sid !== sid || e.claude !== claude) { e.known = null; e.checkedAt = 0; e.sid = sid; e.claude = claude; }
      if (claude && sid) void this.d.links.ensure(where.machine);
      this.publish(e);
      this.check(e);
    }
    for (const [address, e] of [...this.entries]) {
      if (seen.has(address)) continue;
      this.entries.delete(address);
      this.d.facts.setExtra(e.where.key, undefined);
    }
  }

  private linkChanged(machine: string): void {
    for (const e of this.entries.values()) {
      if (e.where.machine !== machine) continue;
      e.known = null;
      e.checkedAt = 0;
      this.publish(e);
      this.check(e);
    }
  }

  private poll(): void {
    for (const e of this.entries.values()) this.check(e);
  }

  private conversationOf(e: Entry): Conversation {
    if (!e.claude) return { available: false, reason: "not-claude" };
    if (!e.sid) return { available: false, reason: "no-session" };
    const link = this.d.links.get(e.where.machine);
    if (link.state === "missing") return { available: false, reason: "no-mdp" };
    if (link.state !== "up") return { available: false, reason: "unreachable" };
    if (e.known === false) return { available: false, reason: "no-session" };
    return e.known === true ? { available: true } : { available: false, reason: "unreachable" };
  }

  private asksOf(e: Entry): AskFact[] {
    return e.sid ? this.d.asks()?.openFor(e.where.machine, e.sid) ?? [] : [];
  }

  private publish(e: Entry): void {
    this.d.facts.setExtra(e.where.key, { session: e.sid ?? "", conversation: this.conversationOf(e), asks: this.asksOf(e) });
  }

  /** Asks the daemon whether it knows the session, unless that is settled (known) or not askable now. */
  private check(e: Entry): void {
    if (this.stopped || !e.claude || !e.sid || e.known === true || e.checking) return;
    if (this.d.links.get(e.where.machine).state !== "up") return;
    // Asked again every `pollMs` while the session is not known; a failed answer is not asked again at once.
    const since = Date.now() - e.checkedAt;
    if (since < (e.known === null ? 1_000 : Math.floor((this.d.pollMs ?? POLL_MS) * 0.9))) return;
    e.checking = true;
    e.checkedAt = Date.now();
    const sid = e.sid;
    void (async () => {
      try {
        const res = await this.d.client.request(e.where.machine, { method: "GET", path: `/api/s/${encodeURIComponent(sid)}/status`, headers: { accept: "application/json" } });
        const chunks: Buffer[] = [];
        for await (const c of res.body) chunks.push(c as Buffer);
        if (res.status !== 200 || e.sid !== sid) return;
        const known = JSON.parse(Buffer.concat(chunks).toString("utf8"))?.known === true;
        if (e.known !== known) { e.known = known; this.publish(e); }
      } catch (err) {
        this.d.log?.(`mdp: ${e.where.key}: status: ${(err as Error).message}`);
      } finally {
        e.checking = false;
      }
    })();
  }
}
