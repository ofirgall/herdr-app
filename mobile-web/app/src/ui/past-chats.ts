/**
 * Past chats, shared by Search, the Chat preview and the Resume sheet (design D16): the rows the last
 * searches returned (keyed by machine and id), the machine a person means, the resume flow.
 */
import { ago, hits, sessionKey, terms, tilde } from "@herdr/agent-model/fr.js";
import type { ChatQuery, ChatRow, DataFailure, HostApi, ResumeAnswer } from "../host/api";
import { terminalHref } from "./route";

export { ago, hits, sessionKey, terms, tilde };

/** A result row with what the preview needs to ask the host for the same chat (its rank on that machine). */
export interface Cached { row: ChatRow; q: string; agent: string | null; account: string | null; offset: number }

const cache = new Map<string, Cached>();
const MAX_CACHED = 600;
/** The last search, for a preview opened from a link (reload) and for re-running the search. */
export const lastSearch: { q: string; agent: string | null; account: string | null } = { q: "", agent: null, account: null };

export function remember(c: Cached): void {
  const key = sessionKey(c.row.machine, c.row.id);
  cache.delete(key);
  cache.set(key, c);
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
}
export const cached = (machine: string, id: string): Cached | undefined => cache.get(sessionKey(machine, id));
export const forgetChats = (): void => { cache.clear(); };

/** Remembers a machine's answer, each row with its rank (`offset` + position). */
export function rememberRows(rows: readonly ChatRow[], q: { q: string; agent: string | null; account: string | null }, offset: number): void {
  rows.forEach((row, i) => remember({ row, ...q, offset: offset + i }));
}

/** The home folder as far as a path shows it (`/home/me`, `/Users/me`): "" when it can't be told. */
export const homeOf = (paths: readonly (string | null | undefined)[]): string => {
  for (const p of paths) { const m = /^\/(?:home|Users)\/[^/]+/.exec(p ?? ""); if (m) return m[0]; }
  return "";
};

/** The time of a row: ISO text as it is, a number as ms (or seconds). */
export function atOf(row: { at?: unknown; timestamp?: unknown }): string {
  const v = row.at ?? row.timestamp;
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return new Date(v < 1e12 ? v * 1000 : v).toISOString();
  return "";
}

/** fr's message count when it gave one. */
export function messageCount(row: ChatRow): number | null {
  for (const k of ["message_count", "messages", "turns", "num_messages"]) {
    const v = row[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return null;
}

export const localTime = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
};

/** A host refusal as one line: "fr is not installed on vps", or its own wording. */
export const failureText = (f: DataFailure, machine?: string): string => {
  if (f.status === 0) return "Your computer's Herdr host isn't answering";
  return f.error || (machine ? `${machine} did not answer` : "That did not work");
};

export interface ResumeDeps {
  api: HostApi;
  token: string;
}

export type ResumeResult = { ok: true; href: string; started: boolean } | { ok: false; error: string };

/**
 * Resume a chat on its own machine. A chat a terminal runs goes to that terminal (nothing is started);
 * else `POST /api/actions/resume` with `machine`, `id`, `requestId` and an optional `folder`. A 404 means the host
 * forgot the row: one search on that machine (by the last query, else the id) fills it again, then one retry
 * with the same `requestId`.
 */
export async function resumeChat(d: ResumeDeps, o: { machine: string; id: string; requestId: string; folder?: string; worktree?: string; ref?: string }): Promise<ResumeResult> {
  const hit = cached(o.machine, o.id);
  if (hit?.row.terminal && !o.folder && !o.worktree) return { ok: true, href: terminalHref(o.machine, hit.row.terminal), started: false };
  const send = () => d.api.resume(d.token, { requestId: o.requestId, machine: o.machine, id: o.id, ...(o.folder ? { folder: o.folder } : {}), ...(o.worktree ? { worktree: o.worktree } : {}), ...(o.ref ? { ref: o.ref } : {}) });
  let r = await send();
  if (!r.ok && r.status === 404) {
    const q = hit ? { q: hit.q, agent: hit.agent, account: hit.account } : { q: o.id, agent: null, account: null };
    const found = await d.api.chats(d.token, { machine: o.machine, q: q.q, ...(q.agent ? { agent: q.agent } : {}), ...(q.account ? { account: q.account } : {}) });
    if (found.ok) { rememberRows(found.data.sessions, q, 0); r = await send(); }
  }
  if (!r.ok) return { ok: false, error: failureText(r, o.machine) };
  return answerHref(r.data);
}

function answerHref(a: ResumeAnswer): ResumeResult {
  if ("focus" in a) return { ok: true, href: terminalHref(a.machine, a.focus), started: false };
  return { ok: true, href: terminalHref(a.machine, a.terminal), started: true };
}

/** A request id for one resume attempt (retries keep it). */
export const newRequestId = (): string => globalThis.crypto?.randomUUID?.() ?? `r-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export type { ChatQuery };
