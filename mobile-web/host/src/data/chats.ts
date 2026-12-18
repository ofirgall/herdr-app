/**
 * Past-chat search and preview (design D3b): fr runs where the chats are. One request searches
 * one machine (`machine` absent = this computer), so a slow or broken machine never holds back
 * another's answer and each failure is a plain 503:
 *   503 {unavailable: "fr", machine, error: <hint>}        fr missing, too old or broken there
 *   503 {unavailable: "machine", machine, error}           the machine is not connected
 *   404                                                    a machine this computer does not know
 * fr's index refresh is rate-limited per machine (once a minute). The last 500 rows returned are
 * kept in `chatsCache`, keyed by `fr.sessionKey(machine, id)`, for the preview and for resume.
 *
 * `GET /api/chats?machine&repo=<key>&name=<name>…` (a Chats card's search) limits the search to those repos (at most
 * `SCOPE_MAX_REPOS` `repo` params, each with a `name` of the same position): one fr search per repo (`fr.scopeQueries`,
 * `dir:<name>` plus the text, no date limit, at most 8 repos, the rest answered as `extra`), each row kept only when
 * `fr.inScope` says its folder's repo key (git's common dir, as `/api/chats/recent` finds it) is one of them, so a look-alike
 * folder (`drift-tools` for `drift`) is dropped; the answers are merged by recency and paged by `offset`.
 *
 * `GET /api/chats/recent?machine&days` is the Chats tab's feed (shared model `conversations.build`): every
 * session whose last turn is within `days` days (default 14), nothing filtered, from the same runner,
 * cache and once-a-minute refresh. It answers `{machine, days, sessions, total, lineage, repos, gone, at}`:
 * `lineage` is that machine's `claude-forks.tsv` text ("" when it has none), `repos` maps each session folder
 * that exists to its git common dir (one `git` shell per batch, cached 5 minutes; a folder that is no repo, or is gone,
 * is left out so the model's path rule decides) and `gone` lists the session folders that no longer exist. Same 503/404 as the search.
 */
import { posix } from "node:path";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { HttpError, reply } from "../router.ts";
import type { ApiRequest } from "../router.ts";
import { withMachine } from "./address.ts";
import { forksFile, fr, resume } from "./conventions.ts";
import type { DataFeature } from "./features.ts";

export const CHATS_PER_PAGE = 150;
export const CHATS_LRU = 500;
/** Most `repo` parameters a scoped search takes. */
export const SCOPE_MAX_REPOS = 50;
export const REFRESH_MS = 60_000;
export const FR_TIMEOUT_MS = 20_000;
/** Recent window: days accepted by `/api/chats/recent`, and the most folders asked of git in one call. */
export const RECENT_MAX_DAYS = 3650;
export const REPOS_TTL_MS = 5 * 60_000;
export const REPOS_MAX_FOLDERS = 400;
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
    const repos = req.query.getAll("repo");
    const scopeNames = req.query.getAll("name");
    if (repos.length > SCOPE_MAX_REPOS) throw new HttpError(400, `at most ${SCOPE_MAX_REPOS} repo parameters`);
    if (repos.some((r) => !r || r.length > 1000 || r.includes("\n"))) throw new HttpError(400, "repo must be a folder path");
    const scope = repos.length ? { repos, names: repos.map((_, i) => scopeNames[i] ?? "") } : null;
    return { q, agent, account, offset, scope };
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
    const { q, agent, account, offset, scope } = read(req);
    const { on, machine } = await target(req.query.get("machine"));
    await refresh(on, machine);
    if (scope) return scoped(on, machine, { q, agent, account, offset }, scope);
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

  /** A card's search: see the file comment. Each query asks for `offset + page` rows so the merged list can be paged. */
  async function scoped(on: string | undefined, machine: string, p: { q: string; agent: string | null; account: string | null; offset: number }, scope: { repos: string[]; names: string[] }) {
    const limit = p.offset + CHATS_PER_PAGE;
    const { queries, extra } = fr.scopeQueries(scope, p.q, { agent: p.agent, account: p.account, limit });
    const ran = await Promise.all(queries.map((args: string[]) => runFr(on, machine, args)));
    const failed = ran.find((r) => "fail" in r);
    if (failed && "fail" in failed) return failed.fail;
    const terminals = (host.core.lines?.live() ?? []).map(withMachine);
    const seen = new Set<string>();
    const found: ChatRow[] = [];
    let full = false;
    for (const r of ran) {
      const out = (r as { stdout: string }).stdout;
      const parsed = fr.parseSessions(out);
      const parseErr = fr.parseError(parsed);
      if (parseErr) return unavailable("fr", machine, String(parseErr));
      if ((parsed as any[]).length >= limit) full = true;
      for (const s of parsed as any[]) {
        const row = rowOf(s, machine, terminals);
        if (row.id && !seen.has(row.id)) { seen.add(row.id); found.push(row); }
      }
    }
    const folders = [...new Set(found.map((s) => (typeof s.directory === "string" ? s.directory : "")).filter((d) => d.startsWith("/") && !d.includes("\n")))].slice(0, REPOS_MAX_FOLDERS);
    const { repos } = await reposOf(on, machine, folders);
    const inside = found.filter((s) => fr.inScope({ directory: typeof s.directory === "string" ? s.directory : undefined }, scope, (f: string) => repos[f]));
    const time = (s: ChatRow) => { const t = new Date(String(s.at ?? "")).getTime(); return Number.isFinite(t) ? t : 0; };
    inside.sort((a, b) => time(b) - time(a));
    const sessions = inside.slice(p.offset, p.offset + CHATS_PER_PAGE);
    for (const s of sessions) chatsCache.set(s);
    // A query that filled its page may have more behind it: say there is one more until the list ends.
    const total = full ? inside.length + 1 : inside.length;
    return { machine, sessions, total, facets: fr.facets(sessions), extra };
  }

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

  // ---- /api/chats/recent -------------------------------------------------------------------

  const repoCache = new Map<string, { at: number; repo: string | null; gone: boolean }>();

  /**
   * The git common dir of each folder (this machine's) and which folders are gone, one shell for the folders not
   * cached. A folder git cannot answer for (not a repo) is in neither.
   */
  async function reposOf(on: string | undefined, machine: string, folders: string[]): Promise<{ repos: Record<string, string>; gone: string[] }> {
    const now = Date.now();
    const repos: Record<string, string> = {};
    const gone: string[] = [];
    const todo: string[] = [];
    const note = (f: string, hit: { repo: string | null; gone: boolean }) => { if (hit.repo) repos[f] = hit.repo; if (hit.gone) gone.push(f); };
    for (const f of folders) {
      const hit = repoCache.get(`${machine}\0${f}`);
      if (hit && now - hit.at < REPOS_TTL_MS) note(f, hit); else todo.push(f);
    }
    for (let i = 0; i < todo.length; i += 100) {
      const batch = todo.slice(i, i + 100);
      // One line per folder: "!" when it is gone, else git's common dir (empty when it is no repo).
      const script = 'for d; do if [ -d "$d" ]; then c=$(git -C "$d" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || c=; printf "%s\\n" "$c"; else printf "!\\n"; fi; done';
      const r = await exec.exec(["sh", "-c", script, "sh", ...batch], { ...(on ? { machine: on } : {}), timeoutMs: 15_000 });
      if (r.code !== 0) continue; // unsure: not cached, the model's path rule decides this time
      const lines = r.stdout.split("\n");
      batch.forEach((f, j) => {
        const line = (lines[j] ?? "").trim();
        const hit = { at: now, repo: line.startsWith("/") ? line : null, gone: line === "!" };
        repoCache.set(`${machine}\0${f}`, hit);
        note(f, hit);
      });
    }
    if (repoCache.size > 5000) for (const k of repoCache.keys()) { repoCache.delete(k); if (repoCache.size <= 2500) break; }
    return { repos, gone };
  }

  /** The text of the machine's fork lineage file ("" when it has none or cannot be read). */
  async function lineageText(on: string | undefined): Promise<string> {
    try {
      let stateDir: string;
      if (!on) stateDir = host.env.XDG_STATE_HOME || posix.join(host.env.HOME || homedir(), ".local", "state");
      else {
        const env = await tools.machine(on);
        if (!env) return "";
        stateDir = env.stateDir;
      }
      const path = forksFile(stateDir);
      return (on ? await exec.readRemoteFile(on, path) : readFileSync(path, "utf8")) ?? "";
    } catch { return ""; }
  }

  ctx.addRoute("GET", "/api/chats/recent", async (req) => {
    const rawDays = req.query.get("days");
    const days = rawDays === null || rawDays === "" ? fr.RECENT_DAYS : Number(rawDays);
    if (!Number.isInteger(days) || days < 1 || days > RECENT_MAX_DAYS) throw new HttpError(400, `days must be a whole number from 1 to ${RECENT_MAX_DAYS}`);
    const { on, machine } = await target(req.query.get("machine"));
    await refresh(on, machine);
    const ran = await runFr(on, machine, fr.recentArgs(days));
    if ("fail" in ran) return ran.fail;
    const parsed = fr.parseSessions(ran.stdout);
    const parseErr = fr.parseError(parsed);
    if (parseErr) return unavailable("fr", machine, String(parseErr));
    const terminals = (host.core.lines?.live() ?? []).map(withMachine);
    const sessions: ChatRow[] = (parsed as any[]).map((s) => rowOf(s, machine, terminals));
    // Newest first in fr's output: cache from the end so the newest rows are the last evicted.
    for (let i = sessions.length - 1; i >= 0; i--) if (sessions[i]!.id) chatsCache.set(sessions[i]!);
    const folders = [...new Set(sessions.map((s) => (typeof s.directory === "string" ? s.directory : "")).filter((d) => d.startsWith("/") && !d.includes("\n")))].slice(0, REPOS_MAX_FOLDERS);
    const [{ repos, gone }, lineage] = await Promise.all([reposOf(on, machine, folders), lineageText(on)]);
    return { machine, days, sessions, total: sessions.length, lineage, repos, gone, at: Date.now() };
  });
};
