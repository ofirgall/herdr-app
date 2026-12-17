/**
 * The Pull requests tab and PR sheet as plain data, from the computer's `herdr.pull-requests` document
 * (shape: docs/documents.md of the agent-model package). Pure: no GitHub, no writes, no throws on odd data.
 */
import { PR_GLYPHS, prTokens } from "@herdr/agent-model/pull-requests.js";
import { scrubToken } from "./pr-glyphs";
import { ago, diffLine, excerpt, prState, reviewerList, threadGroups, titleWords } from "@herdr/agent-model/pr-peek.js";

/** The doc's last check is this old: the computer is not polling (spec: 15 min). */
export const STALE_MS = 15 * 60_000;
/** Checks and threads the sheet lists before "N more". */
export const SHEET_MAX = 8;
export const DESCRIPTION_CHARS = 280;
export const THREAD_CHARS = 320;

export interface PrToken { kind: string; text: string; count?: number; tone: string; color: string; tip: string; pulse?: boolean }

export interface PrCheck { name: string; state: "fail" | "running"; glyph: string; url: string | null }

export interface PrChecks {
  /** Failing then running checks. */
  items: PrCheck[];
  /** "14 passed – 3 skipped +1 more", or null when there is nothing to say. */
  summary: string | null;
  /** The PR's checks page (tap on the summary). */
  pageUrl: string | null;
}

export interface PrRow {
  number: number;
  /** `#N`, `◌#N` for a draft. */
  label: string;
  title: string;
  branch: string;
  url: string | null;
  draft: boolean;
  merged: boolean;
  dim: boolean;
  /** The desktop's glyphs in its order (the number is `label`). */
  glyphs: PrToken[];
  /** Present only when the PR has checks to unfold. */
  checks: PrChecks | null;
  /** The raw PR, for the sheet. */
  pr: any;
}

export interface PrRepo {
  slug: string;
  /** The repo's name, or `owner/name` when two repos share a name. */
  name: string;
  open: number;
  error: string | null;
  /** The repo's pulls page. */
  url: string;
  rows: PrRow[];
}

export interface PrBanner { kind: "error"; text: string }

export type PrsModel =
  | { kind: "none"; subtitle: string; title: string; hint: string }
  | { kind: "unreadable"; title: string; details: string }
  | {
      kind: "ok";
      subtitle: string;
      openCount: number;
      /** The doc's last check is older than 15 minutes. */
      notPolling: boolean;
      banner: PrBanner | null;
      repos: PrRepo[];
      /** "No pull requests": there are watched repos and not one PR to show. */
      empty: boolean;
    };

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** "40s", "5m", "3h", "2d" for the subtitle. */
export function checkedAgo(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/** The first line of an error text (gh's first error line), trimmed to a banner's size. */
export function errorLine(raw: unknown): string | null {
  const line = text(raw).split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (!line) return null;
  return line.length > 200 ? `${line.slice(0, 199).trimEnd()}…` : line;
}

const GLYPH_ORDER = ["conflict", "review", "threads", "bot", "queued", "merged", "ci"];

/** The desktop's row glyphs in its order: conflict, review, human threads, bot threads, queued, merged, CI. */
export function rowGlyphs(pr: any): PrToken[] {
  const tokens = (prTokens(pr) as PrToken[]).filter((t) => t.kind !== "id").map(scrubToken);
  return tokens.sort((a, b) => GLYPH_ORDER.indexOf(a.kind) - GLYPH_ORDER.indexOf(b.kind));
}

const isFailing = (state: string) => /fail|error|cancel|timed|action_required|startup/i.test(state);

/** Failing then running checks, and the summary line the row unfolds. Null when the PR has no checks. */
export function prChecks(pr: any): PrChecks | null {
  const list = (Array.isArray(pr?.checks) ? pr.checks : []).filter((c: any) => isObj(c) && text(c.name));
  const counts = isObj(pr?.ci_counts) ? pr.ci_counts : {};
  const pass = num(counts.pass), fail = num(counts.fail), pending = num(counts.pending), skipped = num(counts.skipped);
  if (!list.length && !(pass + fail + pending + skipped)) return null;
  const mk = (c: any): PrCheck => {
    const bad = isFailing(text(c.state));
    return { name: text(c.name), state: bad ? "fail" : "running", glyph: "", url: text(c.url) || null };
  };
  const failing = list.map(mk).filter((c: PrCheck) => c.state === "fail");
  const running = list.map(mk).filter((c: PrCheck) => c.state === "running");
  const items = [...failing, ...running];
  const hidden = Math.max(0, fail + pending - items.length);
  const parts: string[] = [];
  if (pass) parts.push(`${pass} passed`);
  if (skipped) parts.push(`${skipped} skipped`);
  let summary = parts.join(" – ");
  if (hidden) summary = `${summary} +${hidden} more`.trim();
  const url = text(pr?.url);
  return { items, summary: summary || null, pageUrl: url ? `${url}/checks` : null };
}

function row(pr: any, merged: boolean, dim: boolean): PrRow | null {
  if (!isObj(pr) || !Number.isFinite(pr.number)) return null;
  const draft = !!pr.draft && !pr.merged_at && !pr.queued;
  const checks = merged ? null : prChecks(pr);
  return {
    number: pr.number,
    label: `${draft ? PR_GLYPHS.draft : ""}#${pr.number}`,
    title: text(pr.title),
    branch: text(pr.branch),
    url: text(pr.url) || null,
    draft,
    merged,
    dim: dim || merged || draft,
    glyphs: rowGlyphs(pr),
    checks: checks && (checks.items.length || checks.summary) ? checks : null,
    pr,
  };
}

const when = (iso: unknown): number => { const t = typeof iso === "string" ? Date.parse(iso) : NaN; return Number.isFinite(t) ? t : 0; };

export interface PrsOptions {
  now: number;
  /** Show the merged ones (`⋯ › Show merged`). Default true. */
  showMerged?: boolean;
}

/**
 * The tab from the document's value (`null`/undefined: there is no document). Open PRs come newest
 * first, then the recently merged ones (dimmed). A repo with an error keeps its previous rows, dimmed.
 */
export function buildPrsModel(value: unknown, opts: PrsOptions): PrsModel {
  if (value === null || value === undefined) {
    return { kind: "none", title: "No watched repos", hint: "Open a space in a git repository on your computer.", subtitle: "" };
  }
  if (!isObj(value) || (value.repos !== undefined && value.repos !== null && !isObj(value.repos))) {
    let details = "";
    try { details = JSON.stringify(value) ?? String(value); } catch { details = String(value); }
    return { kind: "unreadable", title: "Pull requests could not be shown", details: details.slice(0, 2000) };
  }
  const repoMap = isObj(value.repos) ? value.repos : {};
  const slugs = Object.keys(repoMap).filter((s) => isObj(repoMap[s]));
  if (!slugs.length) {
    return { kind: "none", title: "No watched repos", hint: "Open a space in a git repository on your computer.", subtitle: "" };
  }
  const nameCount = new Map<string, number>();
  for (const s of slugs) { const n = s.split("/").pop() || s; nameCount.set(n, (nameCount.get(n) ?? 0) + 1); }

  let openCount = 0;
  let rowCount = 0;
  const repos: PrRepo[] = slugs.map((slug) => {
    const r = repoMap[slug];
    const short = slug.split("/").pop() || slug;
    const error = errorLine(r.error);
    const open = (Array.isArray(r.open) ? r.open : [])
      .slice().sort((a: any, b: any) => (when(b?.created_at) - when(a?.created_at)) || (num(b?.number) - num(a?.number)))
      .map((p: any) => row(p, false, !!error));
    const merged = opts.showMerged === false ? [] : (Array.isArray(r.merged) ? r.merged : [])
      .slice().sort((a: any, b: any) => (when(b?.merged_at) - when(a?.merged_at)) || (num(b?.number) - num(a?.number)))
      .map((p: any) => row(p, true, true));
    const rows = [...open, ...merged].filter((x): x is PrRow => !!x);
    const openRows = open.filter((x: PrRow | null) => !!x).length;
    openCount += openRows;
    rowCount += rows.length;
    return {
      slug,
      name: (nameCount.get(short) ?? 0) > 1 ? slug : short,
      open: openRows,
      error,
      url: `https://github.com/${slug}/pulls`,
      rows,
    };
  });

  const polledAt = num(value.polled_at);
  const age = polledAt ? Math.max(0, opts.now - polledAt) : null;
  const notPolling = age !== null && age > STALE_MS;
  const checked = age === null ? "not checked yet" : `checked ${checkedAgo(age)} ago${notPolling ? " · your computer is not polling" : ""}`;
  const err = errorLine(value.error);
  return {
    kind: "ok",
    subtitle: `${openCount} open · ${checked}`,
    openCount,
    notPolling,
    banner: err ? { kind: "error", text: err } : null,
    repos,
    empty: rowCount === 0,
  };
}

// ---------------------------------------------------------------- the PR sheet

export interface ThreadView {
  author: string;
  bot: boolean;
  /** Last two path segments ("src/lib.rs"), "" when none. */
  path: string;
  replies: string | null;
  age: string | null;
  body: string;
  url: string | null;
}

export interface ReviewerChip { who: string; bot: boolean; count: number }

export interface PrSheet {
  number: number;
  url: string | null;
  title: string;
  /** The title as words; a word with a ticket key carries its key (and `url` with a ticket base). */
  words: { text: string; ticket: string | null; url?: string }[];
  state: "open" | "draft" | "queued" | "merged" | "closed";
  /** "open", "draft", "queued", "merged 2h", "closed". */
  pill: string;
  author: string;
  /** "+1,284 −317 · 23 files", or null. */
  diff: string | null;
  age: string | null;
  branch: string;
  /** Only open PRs show the blocks below. */
  merged: boolean;
  description: string;
  checks: SheetChecks | null;
  review: { word: string; who: string[] } | null;
  conflicts: boolean;
  /** One chip per reviewer with open threads, most threads first, bots last as "bot". Null without per-thread data. */
  chips: ReviewerChip[] | null;
  newestThread: ThreadView | null;
  /** The fallback without per-thread data: "N threads", "N bot". */
  threadCounts: { human: number; bot: number };
  threadsFallback: string[];
  repoUrl: string | null;
}

export interface SheetChecks {
  /** "14 passed · 1 failed · 2 running · 3 skipped". */
  summary: string;
  items: PrCheck[];
  more: number;
  /** "Running…" or "Nothing failing" when there is nothing to list. */
  empty: string | null;
  pageUrl: string | null;
}

const BIG = (n: number) => n.toLocaleString("en-US");

function tail2(path: unknown): string {
  return text(path).split("/").filter(Boolean).slice(-2).join("/");
}

export function threadView(u: any, now: number): ThreadView {
  const body = text(u?.body).replace(/\s+/g, " ").trim();
  return {
    author: text(u?.author) || "ghost",
    bot: !!u?.bot,
    path: tail2(u?.path),
    replies: num(u?.replies) > 0 ? `${num(u.replies)} ${num(u.replies) === 1 ? "reply" : "replies"}` : null,
    age: ago(u?.at, now),
    body: body.length > THREAD_CHARS ? `${body.slice(0, THREAD_CHARS - 1).trimEnd()}…` : body,
    url: text(u?.url) || null,
  };
}

/** The PR sheet's blocks (ux-spec 4.3). `slug` is the repo's `owner/name`, `ticketBase` a personal setting. */
export function buildPrSheet(pr: any, opts: { now: number; slug?: string; ticketBase?: string }): PrSheet {
  const now = opts.now;
  const state = prState(pr) as PrSheet["state"];
  const merged = state === "merged";
  const mergedAge = ago(pr?.merged_at, now);
  const counts = isObj(pr?.ci_counts) ? pr.ci_counts : {};
  const checkList = prChecks(pr);
  const groups = threadGroups(pr) as { who: string; bot: boolean; items: any[] }[] | null;
  const humans = num(pr?.threads?.human), bots = num(pr?.threads?.bot);
  const newest = groups
    ? groups.flatMap((g) => g.items).sort((a, b) => when(b?.at) - when(a?.at))[0]
    : undefined;

  let checks: SheetChecks | null = null;
  if (!merged && (checkList || pr?.ci === "pending" || pr?.ci === "fail")) {
    const parts = [
      [num(counts.pass), "passed"], [num(counts.fail), "failed"], [num(counts.pending), "running"], [num(counts.skipped), "skipped"],
    ].filter(([n]) => (n as number) > 0).map(([n, w]) => `${n} ${w}`);
    const items = checkList?.items ?? [];
    checks = {
      summary: parts.join(" · "),
      items: items.slice(0, SHEET_MAX),
      more: Math.max(0, items.length - SHEET_MAX),
      empty: items.length ? null : pr?.ci === "pending" || num(counts.pending) > 0 ? "Running…" : "Nothing failing",
      pageUrl: checkList?.pageUrl ?? null,
    };
  }

  let review: PrSheet["review"] = null;
  if (!merged) {
    const reviewers = reviewerList(pr) as { login: string; state: string }[];
    if (pr?.review === "approved") review = { word: "Approved", who: [] };
    else if (pr?.review === "changes") review = { word: "Changes", who: reviewers.filter((r) => r.state === "changes").map((r) => r.login) };
    else if (pr?.review === "required") review = { word: "Review", who: [] };
  }

  const slug = opts.slug;
  const stats = diffLine(pr) as string | null;
  const diff = stats ? stats.replace(/\+(\d+)/, (_, n) => `+${BIG(Number(n))}`).replace(/−(\d+)/, (_, n) => `−${BIG(Number(n))}`) : null;
  return {
    number: num(pr?.number),
    url: text(pr?.url) || null,
    title: text(pr?.title),
    words: titleWords(pr?.title, opts.ticketBase),
    state,
    pill: state === "merged" ? (mergedAge && mergedAge !== "now" ? `merged ${mergedAge}` : "merged") : state,
    author: text(pr?.author),
    diff,
    age: ago(pr?.created_at, now),
    branch: text(pr?.branch),
    merged,
    description: merged ? "" : excerpt(pr?.body, DESCRIPTION_CHARS),
    checks,
    review,
    conflicts: !merged && !!pr?.conflict,
    chips: merged || !groups ? null : groups.map((g) => ({ who: g.who, bot: g.bot, count: g.items.length })),
    newestThread: merged || !newest ? null : threadView(newest, now),
    threadCounts: { human: humans, bot: bots },
    threadsFallback: merged || groups ? [] : [
      ...(humans ? [`${humans} ${humans === 1 ? "thread" : "threads"}`] : []),
      ...(bots ? [`${bots} bot`] : []),
    ],
    repoUrl: slug ? `https://github.com/${slug}/pulls` : null,
  };
}

export interface ReviewerThreads {
  /** "login · 2 unresolved" (bots: "bots · N unresolved"). */
  header: string;
  threads: ThreadView[];
  /** Threads beyond the 8 shown. */
  more: number;
}

/** One reviewer's threads (`who` is a login, or "bot" for all bots together); null when the PR has no per-thread data. */
export function reviewerThreads(pr: any, who: string, now: number): ReviewerThreads | null {
  const groups = threadGroups(pr) as { who: string; bot: boolean; items: any[] }[] | null;
  const g = groups?.find((x) => x.who === who);
  if (!g) return null;
  const sorted = g.items.slice().sort((a, b) => when(b?.at) - when(a?.at));
  return {
    header: `${g.bot ? "bots" : g.who} · ${g.items.length} unresolved`,
    threads: sorted.slice(0, SHEET_MAX).map((u) => threadView(u, now)),
    more: Math.max(0, sorted.length - SHEET_MAX),
  };
}

/** The open PR's raw object for a branch, with its repo slug (for the sheet). Re-exported lookup helper. */
export function findPr(value: unknown, number: number, slug?: string): { pr: any; slug: string } | null {
  const repos = isObj(value) && isObj(value.repos) ? value.repos : {};
  for (const [s, r] of Object.entries<any>(repos)) {
    if (slug && s !== slug) continue;
    for (const p of [...(Array.isArray(r?.open) ? r.open : []), ...(Array.isArray(r?.merged) ? r.merged : [])]) {
      if (isObj(p) && p.number === number) return { pr: p, slug: s };
    }
  }
  return null;
}
