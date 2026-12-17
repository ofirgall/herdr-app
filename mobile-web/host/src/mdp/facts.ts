/**
 * What the hub says about one agent comes from two writers: the transcript tracker (`data/agents.ts`: title, model,
 * subagents, ...; local agents with a transcript label only) and the conversation tracker (`conversation`, `asks`;
 * every agent on every machine). This merges them into the one `agent` fact per key, so neither erases the other:
 * an agent only the conversation tracker knows gets a summary with empty transcript fields.
 */
import type { Summary } from "../data/agents.ts";
import type { DataHub } from "../data/hub.ts";
import type { Host } from "../host.ts";

export type NoConversation = "not-claude" | "no-session" | "no-mdp" | "unreachable";
export type Conversation = { available: true } | { available: false; reason: NoConversation };

export interface AskChoice { id: string; label: string }
/** An open ask as the Inbox shows it. `choices` only for a single-question single-select question and for a permission ask. */
export interface AskFact {
  id: string;
  kind: "question" | "plan" | "permission";
  summary: string;
  answerable: boolean;
  choices?: AskChoice[];
  /** The exact question text, for a question with `choices` (an answer carries it). */
  question?: string;
}

export interface AgentExtra { session: string; conversation: Conversation; asks: AskFact[] }

const stub = (session: string): Summary => ({
  session, title: null, model: null, modelName: null, context: null, contextText: null, branch: null, folder: null,
  subagents: [], shells: [], running: { subagents: 0, shells: 0 }, lineage: { parent: 0, forks: 0 },
});

export class AgentFacts {
  private base = new Map<string, Summary>();
  private extra = new Map<string, AgentExtra>();
  constructor(private hub: DataHub) {}

  /** The transcript tracker's summary of `key`, or undefined when it stopped tracking it. */
  setBase(key: string, summary: Summary | undefined): void {
    if (summary) this.base.set(key, summary); else this.base.delete(key);
    this.flush(key);
  }

  setExtra(key: string, extra: AgentExtra | undefined): void {
    if (extra) this.extra.set(key, extra); else this.extra.delete(key);
    this.flush(key);
  }

  extraOf(key: string): AgentExtra | undefined { return this.extra.get(key); }

  private flush(key: string): void {
    const b = this.base.get(key);
    const e = this.extra.get(key);
    if (!b && !e) { this.hub.publish("agent", key, undefined); return; }
    this.hub.publish("agent", key, { ...(b ?? stub(e!.session)), ...(e ? { conversation: e.conversation, asks: e.asks } : {}) });
  }
}

const facts = new WeakMap<Host, AgentFacts>();
/** The one `AgentFacts` of a host (the hub's `agent` writer). */
export function factsOf(host: Host, hub: DataHub): AgentFacts {
  let f = facts.get(host);
  if (!f) { f = new AgentFacts(hub); facts.set(host, f); }
  return f;
}
