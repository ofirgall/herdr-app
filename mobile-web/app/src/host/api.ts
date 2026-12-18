/**
 * The Herdr host's HTTP API (`mobile-web/host`), same origin as the app. Pairing routes are open;
 * the others take the device token as `Authorization: Bearer`. The token is never logged here.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HostMachine {
  name: string;
  id?: string;
  host: string;
  port: number;
  user: string;
  fingerprints: string[];
  note?: string;
  source: "host";
}

export interface Excluded { name: string; reason: string }

export interface PairedResult {
  deviceToken: string;
  device: { name: string; fingerprint: string };
  machines: HostMachine[];
  excluded: Excluded[];
}

export type PairPoll =
  | { state: "waiting" | "declined" | "expired" | "paired-collected" }
  | { state: "failed"; error?: string }
  | ({ state: "paired" } & PairedResult);

/** `GET /api/web`: whether the host's web origin is up (design D1). */
export interface WebStatus { available: boolean; origin?: string; reason?: string }

/** `commandDone` and `ezJobs` are absent from a host that predates those kinds. */
export interface PushPrefs { needsYou: boolean; finished: boolean; hideText: boolean; commandDone?: boolean; ezJobs?: boolean }

export interface PushSubscriptionBody { endpoint: string; keys: { p256dh: string; auth: string } }

/** A refusal from the host: HTTP status, the `X-Pair-Reason` header when given, and its `{error}`. */
export class HostApiError extends Error {
  override name = "HostApiError";
  constructor(readonly status: number, message: string, readonly reason?: string, readonly body?: unknown) {
    super(message);
  }
}

/** The host could not be reached at all (offline, not served by a host...). */
export class HostUnreachableError extends Error {
  override name = "HostUnreachableError";
}

// ---------------------------------------------------------------------------------------------
// Data routes (mobile-web/host `data/`, design D3). Shapes are the host handlers' real ones,
// except where marked "from the spec" (new-space and resume actions, create/job events).

export type ToolState = "available" | "missing" | "too-old" | "broken";
export interface ToolFact { ok: boolean; state: ToolState; reason?: string; version?: string; minimum?: string }
export interface Tools { ez: ToolFact; fr: ToolFact; gh: ToolFact; git: ToolFact }
export interface MachineTool { reachable: boolean; fr: ToolFact | null }

export interface SubagentOrShell { id: string; kind: string; description: string; state: string; startedAt: number | null; endedAt: number | null; /** Parent subagent id; absent for top-level. */ parent?: string }

/** Whether an agent's Claude conversation can be read through the host's viewer proxy, and why not. */
export type ConversationFact = { available: true } | { available: false; reason: "not-claude" | "no-session" | "no-mdp" | "unreachable" | (string & {}) };

/** An open ask of Claude (question, plan, permission) the host follows; `choices` only for what one tap can answer. */
export interface AskFact {
  id: string;
  kind: "question" | "plan" | "permission" | (string & {});
  summary: string;
  /** The exact question text of a single-select question (what its answer names). */
  question?: string;
  answerable: boolean;
  choices?: { id: string; label: string }[];
}

/** One agent's facts in the snapshot, keyed `<machine>/<address>`. Never prompt or reply text. */
export interface AgentSummary {
  session: string;
  title: string | null;
  model: string | null;
  modelName: string | null;
  context: number | null;
  contextText: string | null;
  branch: string | null;
  folder: string | null;
  subagents: SubagentOrShell[];
  shells: SubagentOrShell[];
  running: { subagents: number; shells: number };
  lineage: { parent: number; forks: number };
  /** Absent from a host that predates conversations: treated as none (the terminal opens). */
  conversation?: ConversationFact;
  /** The agent's open asks, oldest first; absent from an older host. */
  asks?: AskFact[];
}

export interface GitPlace { machine: string; folder: string; repo: string; top: string; branch: string; ahead: number; behind: number; linked: boolean }
export interface NoGitPlace { machine: string; folder: string; git: null }
export type Place = GitPlace | NoGitPlace;

export interface RunningJob { id: string; name: string; repoPath: string; stage: string | null }
export interface JobDone { id: string; name: string | null; repoPath: string | null; path: string }
export interface JobFailed { id: string; name: string | null; repoPath: string | null; error: string | null; log: string | null }

/** An ez create the host started for the phone (`creates` in the snapshot, `create` events). Finished ones stay 10 minutes. */
export interface HostCreate {
  id: string;
  branch: string;
  /** The repo folder the worktree is made from. */
  repo: string;
  space: string;
  state: "creating" | "ready" | "failed";
  /** What the space is called: the name the person typed, else the branch. */
  name?: string;
  terminal?: string;
  error?: string;
  /** ez's log of a failed job. */
  log?: string;
}

export type PrPollerState = "idle" | "polling" | "deferring" | "no-repos" | "no-gh" | "error";
export interface PrPollerFact { holder: string | null; state: PrPollerState; text: string; polledAt?: number }

/** Action names a host lists in `snapshot.actions`; unknown future names are plain strings. */
export type ActionName = "new-space" | "agent" | "fork" | "resume" | "watch" | (string & {});

export interface Snapshot {
  seq: number;
  machine: string;
  actions: ActionName[];
  tools: Tools;
  machineTools: Record<string, MachineTool>;
  agents: Record<string, AgentSummary>;
  places: Record<string, Place>;
  jobs: RunningJob[];
  creates: HostCreate[];
  watches: string[];
  prPoller: PrPollerFact;
}

/** Every event of `GET /api/data/events`; each carries the host's growing `seq`. */
export type DataEvent =
  | ({ type: "snapshot" } & Snapshot)
  | { type: "agent"; seq: number; key: string; value: AgentSummary }
  | { type: "agent-gone"; seq: number; key: string }
  | { type: "place"; seq: number; key: string; value: Place }
  | { type: "jobs"; seq: number; value: RunningJob[] }
  | ({ type: "job-done"; seq: number } & JobDone)
  | ({ type: "job-failed"; seq: number } & JobFailed)
  | { type: "create"; seq: number; key: string; value: HostCreate; gone?: undefined }
  | { type: "create"; seq: number; key: string; gone: true; value?: undefined }
  | { type: "watches"; seq: number; value: string[] }
  | { type: "tools"; seq: number; tools: Tools; machineTools: Record<string, MachineTool> }
  | { type: "pr-poller"; seq: number; value: PrPollerFact };

export type DataEventType = DataEvent["type"];

export interface PeekLineageLink { id: string; label: string; terminal: string | null }

/** `GET /api/agents/:machine/:address/peek`. */
export type Peek =
  | { available: false; reason: "remote" | "no-transcript" | "unreadable" | (string & {}) }
  | {
    available: true;
    machine: string;
    address: string;
    title: string | null;
    prompt: string | null;
    reply: string | null;
    recap: string | null;
    model: string | null;
    modelName: string | null;
    context: number | null;
    contextText: string | null;
    cwd: string | null;
    branch: string | null;
    replyAt: number | null;
    recapAt: number | null;
    truncated: boolean;
    readAt: number;
    forkedFrom?: PeekLineageLink | null;
    forks?: PeekLineageLink[];
    more?: number;
  };

export interface Projects { repos: unknown[]; workspaces: unknown[] }
export interface BranchRow {
  name: string; open: boolean; checkout: string | null; origin: boolean;
  current?: boolean; isDefault?: boolean; committedAt?: string | null;
}
export interface Branches { branches: BranchRow[] }

export interface Worktree { path: string; branch: string | null; main: boolean; locked: boolean; lastCommitAt: number | null; space: string | null }
export interface Worktrees { repo: { main: string; top: string } | null; worktrees: Worktree[]; more: number }

/** `GET /api/new-space/options`: `tiles` and `cards` are the shared new-space model's (opaque here). */
export interface NewSpaceOptions { tiles: any[]; cards: any[]; suggestedBranch: string; ez: boolean }

/** A past-chat row: fr's fields plus these. */
export interface ChatRow {
  id: string;
  machine: string;
  terminal: string | null;
  account: string;
  at: unknown;
  title?: string | null;
  agent?: string | null;
  directory?: string | null;
  snippet?: string;
  [k: string]: unknown;
}
/** `scope`: only chats of these repos (git keys) and their worktrees, with no date limit (a Chats card's search). */
export interface ChatQuery { machine?: string; q?: string; agent?: string; account?: string; offset?: number; scope?: { repos: string[]; names: string[] } }
export interface Chats { machine: string; sessions: ChatRow[]; total: number; facets: unknown; /** A scoped search: the repos beyond the cap that were not searched. */ extra?: { repos: string[]; names: string[] } | null }
/** `GET /api/chats/recent`: every session of the last `days` days of one machine, its fork lineage (the forks file's text) the git repo of each folder that exists and the folders that are gone. */
export interface RecentChats { machine: string; days: number; sessions: ChatRow[]; total: number; lineage: string; repos: Record<string, string>; gone?: string[]; at: number }
export interface ChatTurn { role: "user" | "agent" | "other" | (string & {}); text: string }
export interface ChatPreview {
  machine: string; id: string; title: string | null; agent: string | null; account: string;
  directory: string | null; at: unknown; turns: ChatTurn[]; truncated: boolean;
}

export interface NewSpaceBody { requestId: string; machine?: string; folder: string; tile: string; task?: string; branch?: string; name?: string; tab?: string; parent?: string }
export interface AgentBody { requestId: string; machine?: string; address: string; tile: string; task?: string }
export interface ForkBody { requestId: string; machine?: string; address: string; message?: string }
export interface ResumeBody { requestId: string; machine?: string; id: string; folder?: string; /** Recreate a deleted worktree first: the choice id of `chatWorktree`'s plan. */ worktree?: string; /** The typed ref of the "ref" choice. */ ref?: string }
/** One way to recreate a deleted worktree (the shared `resume.worktreePlan`'s choices). */
export interface WorktreeChoice { id: "local" | "remote" | "new" | "ref" | (string & {}); label: string; ref?: string; branch?: string; needsRef?: boolean }
/** `GET /api/chats/worktree`: `plan` is null when the folder exists or was no known worktree. */
export interface ChatWorktree {
  machine: string; id: string; folder: string; gone: boolean;
  plan: { root: string; repo: string; name: string; layout: "claude" | "ez"; ez: boolean; registered: boolean; choices: WorktreeChoice[] } | null;
}

/** New space (from the spec): a terminal, an existing space to focus, or an ez create in flight. */
export type NewSpaceAnswer = { terminal: string; space: string } | { focus: string } | { creating: string; space?: string };
export interface AgentAnswer { terminal: string; space: string }
export interface ForkAnswer { terminal: string; session: string; space: string }
export type ResumeAnswer = { machine: string; terminal: string; space: string } | { machine: string; focus: string };
export interface WatchAnswer { machine: string; address: string; watching: boolean }

/** Why a data call gave no answer. 404, 401, 503 and an unreachable host are `unavailable`. */
export interface DataFailure {
  ok: false;
  /** The feature is not there (old host, unknown phone, tool or machine down): hide or grey it. */
  unavailable: boolean;
  /** HTTP status; 0 when the host could not be reached. */
  status: number;
  error: string;
  /** A 503's `unavailable` field: which part is missing. */
  what?: "fr" | "ez" | "git" | "machine" | (string & {});
  machine?: string;
  /** The refusal's whole JSON body (a 504 fork carries `terminal`). */
  body?: unknown;
}
export type DataResult<T> = { ok: true; data: T } | DataFailure;

const UNAVAILABLE_STATUS = new Set([401, 404, 503]);

function failure(e: unknown): DataFailure {
  if (e instanceof HostApiError) {
    const b = (e.body && typeof e.body === "object" ? e.body : {}) as Record<string, unknown>;
    return {
      ok: false, unavailable: UNAVAILABLE_STATUS.has(e.status), status: e.status, error: e.message,
      ...(typeof b.unavailable === "string" ? { what: b.unavailable } : {}),
      ...(typeof b.machine === "string" ? { machine: b.machine } : {}),
      ...(e.body !== undefined ? { body: e.body } : {}),
    };
  }
  if (e instanceof HostUnreachableError) return { ok: false, unavailable: true, status: 0, error: e.message };
  throw e;
}

// ---------------------------------------------------------------------------------------------
// Server-sent events over fetch (EventSource cannot send `Authorization`).

export interface SseMessage { event: string; data: string; id?: string }

/**
 * An incremental SSE parser. Feed it bytes (or text) cut anywhere, including inside a multi-byte
 * character or between `\r` and `\n`; it calls `onMessage` for every complete event. Comments
 * (`: ping`) are dropped; several `data:` lines join with `\n`; an event without data is dropped.
 */
export class SseParser {
  private decoder = new TextDecoder("utf-8");
  private buf = "";
  private skipLf = false;
  private first = true;
  private event = "";
  private data: string[] = [];
  private id: string | undefined;
  /** The last `retry:` value the host sent, ms. */
  retry: number | undefined;

  constructor(private onMessage: (m: SseMessage) => void) {}

  push(chunk: Uint8Array | string): void {
    let text = typeof chunk === "string" ? chunk : this.decoder.decode(chunk, { stream: true });
    if (this.first && text.length) { this.first = false; if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); }
    if (this.skipLf && text.length) { this.skipLf = false; if (text[0] === "\n") text = text.slice(1); }
    this.buf += text;
    let start = 0;
    for (let i = 0; i < this.buf.length; i++) {
      const c = this.buf[i];
      if (c !== "\n" && c !== "\r") continue;
      this.line(this.buf.slice(start, i));
      if (c === "\r") { if (this.buf[i + 1] === "\n") i++; else if (i + 1 === this.buf.length) this.skipLf = true; }
      start = i + 1;
    }
    this.buf = this.buf.slice(start);
  }

  private line(l: string): void {
    if (l === "") {
      if (this.data.length) {
        this.onMessage({ event: this.event || "message", data: this.data.join("\n"), ...(this.id !== undefined ? { id: this.id } : {}) });
      }
      this.event = ""; this.data = [];
      return;
    }
    if (l[0] === ":") return;
    const i = l.indexOf(":");
    const field = i < 0 ? l : l.slice(0, i);
    let value = i < 0 ? "" : l.slice(i + 1);
    if (value[0] === " ") value = value.slice(1);
    if (field === "event") this.event = value;
    else if (field === "data") this.data.push(value);
    else if (field === "id") this.id = value;
    else if (field === "retry" && /^\d+$/.test(value)) this.retry = Number(value);
  }
}

/** Turns one SSE message into a typed event; unknown names and bad JSON give null. */
export function toDataEvent(m: SseMessage): DataEvent | null {
  let d: any;
  try { d = JSON.parse(m.data); } catch { return null; }
  if (!d || typeof d !== "object") return null;
  switch (m.event) {
    case "snapshot": case "agent": case "agent-gone": case "place": case "jobs": case "job-done":
    case "job-failed": case "create": case "watches": case "tools": case "pr-poller":
      return { ...d, type: m.event } as DataEvent;
    default: return null;
  }
}

export type StreamState = "connecting" | "open" | "reconnecting" | "unavailable" | "closed";

export interface EventStreamOptions {
  onEvent: (e: DataEvent) => void;
  onState?: (s: StreamState, why?: string) => void;
  /** Backoff after a failed or ended stream: `baseMs * 2^n`, capped at `maxMs`; reset by a snapshot. */
  baseMs?: number;
  maxMs?: number;
  /** No byte (heartbeats come every 25 s) for this long: drop the stream and reconnect. 0 = never. */
  idleMs?: number;
  /** Injectable for tests; default `setTimeout`. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const sleepFor = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  if (signal.aborted) return resolve();
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); signal.removeEventListener("abort", done); resolve(); }
  signal.addEventListener("abort", done);
});

function query(p: Record<string, string | number | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== "") u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : "";
}

export class HostApi {
  constructor(private fetchImpl: FetchLike = (i, init) => fetch(i, init), private base = "") {}

  /** A raw request on the host's origin, for what is not JSON (the conversation proxy's data and event streams); the caller adds `Authorization`. */
  raw(path: string, init?: RequestInit): Promise<Response> {
    return this.fetchImpl(this.base + path, init);
  }

  private async request<T>(method: string, path: string, o: { token?: string; body?: unknown } = {}): Promise<T> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (o.body !== undefined) headers["content-type"] = "application/json";
    if (o.token) headers.authorization = `Bearer ${o.token}`;
    let res: Response;
    try {
      res = await this.fetchImpl(this.base + path, { method, headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}), cache: "no-store" });
    } catch (e) {
      throw new HostUnreachableError(`could not reach the computer: ${(e as Error).message}`);
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = json && typeof json.error === "string" ? json.error : `HTTP ${res.status}`;
      throw new HostApiError(res.status, msg, res.headers.get("X-Pair-Reason") ?? undefined, json ?? undefined);
    }
    return json as T;
  }

  /** True only when a Herdr host answers `/api/health` with `{ok: true}`. */
  async health(): Promise<boolean> {
    try {
      const r = await this.request<{ ok?: unknown }>("GET", "/api/health");
      return r?.ok === true;
    } catch {
      return false;
    }
  }

  pair(body: { code: string; publicKeyLine: string; deviceName: string }): Promise<{ id: string }> {
    return this.request("POST", "/api/pair", { body });
  }

  pollPair(id: string): Promise<PairPoll> {
    return this.request("GET", `/api/pair/${encodeURIComponent(id)}`);
  }

  machines(token: string): Promise<{ machines: HostMachine[]; excluded: Excluded[] }> {
    return this.request("GET", "/api/machines", { token });
  }

  pushKey(token: string): Promise<{ publicKey: string }> {
    return this.request("GET", "/api/push/key", { token });
  }

  subscribe(token: string, subscription: PushSubscriptionBody, userAgent: string): Promise<unknown> {
    return this.request("POST", "/api/push/subscribe", { token, body: { subscription, userAgent } });
  }

  unsubscribe(token: string, endpoint: string): Promise<unknown> {
    return this.request("POST", "/api/push/unsubscribe", { token, body: { endpoint } });
  }

  prefs(token: string): Promise<PushPrefs> {
    return this.request("GET", "/api/push/prefs", { token });
  }

  setPrefs(token: string, patch: Partial<PushPrefs>): Promise<PushPrefs> {
    return this.request("PUT", "/api/push/prefs", { token, body: patch });
  }

  /** Whether this host serves web panes (its web origin), and why not. */
  web(token: string): Promise<WebStatus> {
    return this.request("GET", "/api/web", { token });
  }

  /** A one-use ticket URL on the web origin for one web pane (`machine` as the host names it). */
  webOpen(token: string, body: { machine: string; url: string }): Promise<{ url: string }> {
    return this.request("POST", "/api/web/open", { token, body });
  }

  badge(token: string): Promise<{ count: number }> {
    return this.request("GET", "/api/push/badge", { token });
  }

  // ------------------------------------------------------------------ data routes

  /** Runs a request and folds a refusal into a `DataResult` (404, 401, 503 and offline are `unavailable`). */
  private async data<T>(method: string, path: string, token: string, body?: unknown): Promise<DataResult<T>> {
    try {
      return { ok: true, data: await this.request<T>(method, path, { token, ...(body !== undefined ? { body } : {}) }) };
    } catch (e) {
      return failure(e);
    }
  }

  snapshot(token: string): Promise<DataResult<Snapshot>> {
    return this.data("GET", "/api/data/snapshot", token);
  }

  peek(token: string, machine: string, address: string): Promise<DataResult<Peek>> {
    return this.data("GET", `/api/agents/${encodeURIComponent(machine)}/${encodeURIComponent(address)}/peek`, token);
  }

  place(token: string, folder: string, machine?: string): Promise<DataResult<Place>> {
    return this.data("GET", `/api/places${query({ machine, folder })}`, token);
  }

  projects(token: string): Promise<DataResult<Projects>> {
    return this.data("GET", "/api/projects", token);
  }

  branches(token: string, repo: string): Promise<DataResult<Branches>> {
    return this.data("GET", `/api/projects/branches${query({ repo })}`, token);
  }

  worktrees(token: string, folder: string, machine?: string): Promise<DataResult<Worktrees>> {
    return this.data("GET", `/api/worktrees${query({ machine, folder })}`, token);
  }

  newSpaceOptions(token: string, machine?: string): Promise<DataResult<NewSpaceOptions>> {
    return this.data("GET", `/api/new-space/options${query({ machine })}`, token);
  }

  chats(token: string, q: ChatQuery = {}): Promise<DataResult<Chats>> {
    const u = new URLSearchParams(query({ machine: q.machine, q: q.q, agent: q.agent, account: q.account, offset: q.offset }).slice(1));
    for (const [i, repo] of (q.scope?.repos ?? []).entries()) { u.append("repo", repo); u.append("name", q.scope?.names[i] ?? ""); }
    const text = u.toString();
    return this.data("GET", `/api/chats${text ? `?${text}` : ""}`, token);
  }

  /** Where a deleted worktree's branch can point (for Resume). */
  chatWorktree(token: string, machine: string, id: string): Promise<DataResult<ChatWorktree>> {
    return this.data("GET", `/api/chats/worktree${query({ machine, id })}`, token);
  }

  /** The Chats tab's feed for one machine (`machine` absent: the paired computer). */
  chatsRecent(token: string, q: { machine?: string; days?: number } = {}): Promise<DataResult<RecentChats>> {
    return this.data("GET", `/api/chats/recent${query({ machine: q.machine, days: q.days })}`, token);
  }

  chat(token: string, machine: string, id: string, q: Omit<ChatQuery, "machine"> = {}): Promise<DataResult<ChatPreview>> {
    return this.data("GET", `/api/chats/${encodeURIComponent(machine)}/${encodeURIComponent(id)}${query({ q: q.q, agent: q.agent, account: q.account, offset: q.offset })}`, token);
  }

  newSpace(token: string, body: NewSpaceBody): Promise<DataResult<NewSpaceAnswer>> {
    return this.data("POST", "/api/actions/new-space", token, body);
  }

  startAgent(token: string, body: AgentBody): Promise<DataResult<AgentAnswer>> {
    return this.data("POST", "/api/actions/agent", token, body);
  }

  fork(token: string, body: ForkBody): Promise<DataResult<ForkAnswer>> {
    return this.data("POST", "/api/actions/fork", token, body);
  }

  resume(token: string, body: ResumeBody): Promise<DataResult<ResumeAnswer>> {
    return this.data("POST", "/api/actions/resume", token, body);
  }

  watch(token: string, body: { address: string; machine?: string; requestId?: string }): Promise<DataResult<WatchAnswer>> {
    return this.data("POST", "/api/notify/watch", token, body);
  }

  unwatch(token: string, machine: string, address: string): Promise<DataResult<WatchAnswer>> {
    return this.data("DELETE", `/api/notify/watch/${encodeURIComponent(machine)}/${encodeURIComponent(address)}`, token);
  }

  /**
   * Follows `GET /api/data/events` with a Bearer header. Every (re)connect begins with a full
   * `snapshot` event, so a consumer replaces its state on each one. Reconnects with backoff after a
   * network error, a 5xx or a stream that ends; 401 and 404 stop it (`unavailable`), because
   * retrying cannot help. Returns `close()`.
   */
  openEvents(token: string, o: EventStreamOptions): { close(): void } {
    const ctl = new AbortController();
    const baseMs = o.baseMs ?? 1000;
    const maxMs = o.maxMs ?? 30_000;
    const idleMs = o.idleMs ?? 70_000;
    const sleep = o.sleep ?? sleepFor;
    const state = (s: StreamState, why?: string) => { if (!ctl.signal.aborted || s === "closed") o.onState?.(s, why); };

    const run = async () => {
      let failures = 0;
      while (!ctl.signal.aborted) {
        const conn = new AbortController();
        const stop = () => conn.abort();
        ctl.signal.addEventListener("abort", stop);
        let idle: ReturnType<typeof setTimeout> | undefined;
        const touch = () => { if (idleMs > 0) { clearTimeout(idle); idle = setTimeout(() => conn.abort(), idleMs); } };
        let why = "the stream ended";
        try {
          state(failures ? "reconnecting" : "connecting");
          touch();
          let res: Response;
          try {
            res = await this.fetchImpl(this.base + "/api/data/events", {
              method: "GET",
              headers: { accept: "text/event-stream", authorization: `Bearer ${token}` },
              cache: "no-store",
              signal: conn.signal,
            });
          } catch (e) {
            why = `could not reach the computer: ${(e as Error).message}`;
            throw why;
          }
          if (!res.ok) {
            if (res.status === 401 || res.status === 404) {
              state("unavailable", `HTTP ${res.status}`);
              void res.body?.cancel().catch(() => {});
              return;
            }
            why = `HTTP ${res.status}`;
            void res.body?.cancel().catch(() => {});
            throw why;
          }
          if (!res.body) { why = "no stream body"; throw why; }
          const parser = new SseParser((m) => {
            const ev = toDataEvent(m);
            if (!ev) return;
            if (ev.type === "snapshot") failures = 0;
            o.onEvent(ev);
          });
          state("open");
          const reader = res.body.getReader();
          // A body that is not tied to the request's signal still ends when we abort.
          conn.signal.addEventListener("abort", () => { void reader.cancel().catch(() => {}); });
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            touch();
            parser.push(value);
          }
        } catch (e) {
          if (typeof e !== "string") why = ctl.signal.aborted ? "closed" : (e as Error).message || why;
        } finally {
          clearTimeout(idle);
          ctl.signal.removeEventListener("abort", stop);
        }
        if (ctl.signal.aborted) return;
        failures++;
        state("reconnecting", why);
        await sleep(Math.min(maxMs, baseMs * 2 ** Math.min(failures - 1, 16)), ctl.signal);
      }
    };
    void run().finally(() => { if (ctl.signal.aborted) o.onState?.("closed"); });
    return { close: () => ctl.abort() };
  }
}
