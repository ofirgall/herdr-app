/**
 * Past-chat search and preview (design D3b): fr runs where the chats are. One request searches
 * one machine (`machine` absent = this computer), so a slow or broken machine never holds back
 * another's answer and each failure is a plain 503:
 *   503 {unavailable: "fr", machine, error: <hint>}        fr missing, too old or broken there
 *   503 {unavailable: "machine", machine, error}           the machine is not connected
 *   404                                                    a machine this computer does not know
 * fr's index refresh is rate-limited per machine (once a minute). The last 500 rows returned are
 * kept in `chatsCache`, keyed by `fr.sessionKey(machine, id)`, for the preview and for resume.
 */
import { HttpError, reply } from "../router.ts";
import type { ApiRequest } from "../router.ts";
import { withMachine } from "./address.ts";
import { fr, resume } from "./conventions.ts";
import type { DataFeature } from "./features.ts";

export const CHATS_PER_PAGE = 150;
export const CHATS_LRU = 500;
export const REFRESH_MS = 60_000;
export const FR_TIMEOUT_MS = 20_000;
/** Preview text and row snippet limits (characters). */
export const PREVIEW_CHARS = 8000;
export const SNIPPET_CHARS = 400;

/** A session row as `/api/chats` answers it (fr's fields, plus these). */
export interface ChatRow {
  id: string;
  machine: string;
  terminal: string | null;
  account: string;
  at: unknown;
  [k: string]: unknown;
}

/** The last 500 rows returned by `/api/chats`, least recently used out first. */
export class ChatsCache {
  private rows = new Map<string, ChatRow>();
  constructor(private max = CHATS_LRU) {}

  set(row: ChatRow): void {
    const key = fr.sessionKey(row.machine, row.id);
    this.rows.delete(key);
    this.rows.set(key, row);
    while (this.rows.size > this.max) this.rows.delete(this.rows.keys().next().value as string);
  }

  /** The row for a chat on a machine, or undefined. Reading refreshes it. */
  get(machine: string, id: string): ChatRow | undefined {
    const key = fr.sessionKey(machine, id);
    const row = this.rows.get(key);
    if (row) { this.rows.delete(key); this.rows.set(key, row); }
    return row;
  }

  clear(): void { this.rows.clear(); }
  get size(): number { return this.rows.size; }
}

/** Shared with resume (a later executor reads `chatsCache.get(machine, id)`). */
export const chatsCache = new ChatsCache();

const unavailable = (what: "fr" | "machine", machine: string, error: string) => reply(503, { unavailable: what, machine, error });

const text = (s: string | null, max: number): string | null => (s && s.length > max ? s.slice(0, max) : s);

export const chatsFeature: DataFeature = (ctx) => {
  const { exec, tools, host } = ctx;
  const refreshed = new Map<string, { at: number; pending: Promise<void> | null }>();

  /** The machine name to run on (undefined: this computer), and its display name. 404 when unknown. */
  async function target(name: string | null | undefined): Promise<{ on: string | undefined; machine: string }> {
    const on = await exec.resolve(name);
    return { on, machine: on ?? exec.thisMachine };
  }

  /** Runs fr on the machine; returns stdout or a 503 `Reply`. */
  async function runFr(on: string | undefined, machine: string, args: string[]): Promise<{ stdout: string } | { fail: ReturnType<typeof reply> }> {
    if (on) {
      const m = (await exec.machines()).find((x) => x.name === on);
      if (m && m.state !== "connected") return { fail: unavailable("machine", machine, `${machine} is not connected`) };
    }
    let tool;
    try { tool = await tools.get("fr", on); } catch (e) { return { fail: unavailable("machine", machine, `${machine} is not connected`) }; }
    if (tool.state !== "available" || !tool.path) {
      return { fail: unavailable("fr", machine, tool.hint ?? "fr is not available") };
    }
    const r = await exec.exec([tool.path, ...args], { ...(on ? { machine: on } : {}), timeoutMs: FR_TIMEOUT_MS });
    if (r.code === null || r.code === 127) {
      if (on && r.error && !/ENOENT|not found/i.test(r.error)) return { fail: unavailable("machine", machine, `${machine} is not connected`) };
      tools.invalidate("fr", on);
      return { fail: unavailable("fr", machine, `fr could not run${r.error ? `: ${r.error}` : ""}`) };
    }
    if (r.code !== 0 && !r.stdout.trim()) {
      return { fail: unavailable("fr", machine, `fr failed${r.stderr ? `: ${r.stderr.trim().split("\n")[0]}` : ""}`) };
    }
    return { stdout: r.stdout };
  }

  /** At most once a minute per machine; concurrent searches share the run. A failed refresh never fails a search. */
  async function refresh(on: string | undefined, machine: string): Promise<void> {
    const state = refreshed.get(machine);
    if (state?.pending) return state.pending;
    if (state && Date.now() - state.at < REFRESH_MS) return;
    const entry = { at: Date.now(), pending: null as Promise<void> | null };
    refreshed.set(machine, entry);
    entry.pending = runFr(on, machine, fr.refreshArgs()).then(() => undefined, () => undefined).finally(() => { entry.pending = null; });
    return entry.pending;
  }

  const read = (req: ApiRequest) => {
    const q = req.query.get("q") ?? "";
    const agent = req.query.get("agent") || null;
    const account = req.query.get("account") || null;
    const rawOffset = req.query.get("offset");
    const offset = rawOffset === null || rawOffset === "" ? 0 : Number(rawOffset);
    if (!Number.isInteger(offset) || offset < 0) throw new HttpError(400, "offset must be a whole number of 0 or more");
    if (q.length > 500) throw new HttpError(400, "q is too long");
    return { q, agent, account, offset };
  };

  const rowOf = (s: any, machine: string, terminals: readonly unknown[]): ChatRow => {
    const id = String(s?.id ?? "");
    const snippet = typeof s?.snippet === "string" ? text(s.snippet, SNIPPET_CHARS) : undefined;
    return {
      ...s,
      id,
      machine,
      account: fr.sessionAccount(s),
      at: s?.at ?? s?.timestamp ?? s?.updated_at ?? s?.modified_at ?? s?.last_message_at ?? null,
      ...(snippet !== undefined ? { snippet } : {}),
      terminal: id ? resume.runningTerminal(id, terminals as any[], { machine: machine === exec.thisMachine ? null : machine }) : null,
    };
  };

  ctx.addRoute("GET", "/api/chats", async (req) => {
    const { q, agent, account, offset } = read(req);
    const { on, machine } = await target(req.query.get("machine"));
    await refresh(on, machine);
    const ran = await runFr(on, machine, fr.searchArgs(q, { agent, account, offset, limit: CHATS_PER_PAGE }));
    if ("fail" in ran) return ran.fail;
    const parsed = fr.parseSessions(ran.stdout);
    const parseErr = fr.parseError(parsed);
    if (parseErr) return unavailable("fr", machine, String(parseErr));
    const terminals = (host.core.lines?.live() ?? []).map(withMachine);
    const sessions: ChatRow[] = (parsed as any[]).slice(0, CHATS_PER_PAGE).map((s) => rowOf(s, machine, terminals));
    for (const s of sessions) if (s.id) chatsCache.set(s);
    return { machine, sessions, total: fr.parseTotal(ran.stdout) ?? sessions.length, facets: fr.facets(sessions) };
  });

  ctx.addRoute("GET", "/api/chats/:machine/:id", async (req) => {
    const { q, agent, account, offset } = read(req);
    const id = req.params.id!;
    const { on, machine } = await target(req.params.machine);
    const row = chatsCache.get(machine, id);
    if (!row) throw new HttpError(404, "that chat is not in the recent results; search again");
    const ran = await runFr(on, machine, fr.searchArgs(q, { agent, account, offset, limit: 1, snippet: true }));
    if ("fail" in ran) return ran.fail;
    const found = (fr.parseSessions(ran.stdout) as any[])[0];
    if (!found || String(found.id) !== id) throw new HttpError(404, "the results changed; search again");
    let budget = PREVIEW_CHARS;
    let truncated = false;
    const turns: { role: string; text: string }[] = [];
    for (const t of fr.turns(found.snippet) as { role: string; text: string }[]) {
      if (budget <= 0) { truncated = true; break; }
      if (t.text.length > budget) { turns.push({ role: t.role, text: t.text.slice(0, budget) }); truncated = true; budget = 0; break; }
      turns.push(t);
      budget -= t.text.length;
    }
    return {
      machine, id,
      title: row.title ?? null, agent: row.agent ?? null, account: row.account, directory: row.directory ?? null, at: row.at,
      turns, truncated,
    };
  });
};
