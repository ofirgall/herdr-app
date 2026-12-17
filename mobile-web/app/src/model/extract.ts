/**
 * URLs, paths and words from the text of a terminal's visible buffer, for the long-press text sheet.
 * Pure. Every list is newest first (the bottom of the screen first), without repeats.
 */

export interface Extracted {
  urls: string[];
  /** File paths as typed, without a trailing `:line:col`. */
  paths: PathHit[];
  words: string[];
}

export interface PathHit { path: string; line?: number; col?: number }

export interface ExtractOptions {
  /** Most entries per list. Default 40. */
  limit?: number;
  /** Shortest word. Default 3. */
  minWord?: number;
}

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`\u2018\u2019\u201c\u201d]+/gi;
// absolute (/x), home (~/x), dot (./x ../x) paths, or relative ones with a slash whose last part has an extension
const PATH_RE = /(?<![\w/:.@~%+-])(?:(?:~|\.{1,2})?\/[\w.@%+~-]+(?:\/[\w.@%+~-]+)*\/?|[\w.@+-]+(?:\/[\w.@+-]+)*\/[\w@+-]+\.[A-Za-z][\w-]*)(?::(\d+)(?::(\d+))?)?(?![\w/])/g;
const WORD_RE = /[A-Za-z0-9_][A-Za-z0-9_-]*/g;

/** Takes off trailing punctuation that belongs to the sentence, keeping a bracket that is balanced. */
export function trimTrail(s: string): string {
  let t = s;
  for (;;) {
    const last = t[t.length - 1];
    if (!last) return t;
    if (/[.,;:!?'"*>]/.test(last)) { t = t.slice(0, -1); continue; }
    const open = ({ ")": "(", "]": "[", "}": "{" } as Record<string, string>)[last];
    if (open) {
      const opens = t.split(open).length - 1, closes = t.split(last).length - 1;
      if (closes > opens) { t = t.slice(0, -1); continue; }
    }
    return t;
  }
}

function pushUnique<T>(list: T[], seen: Set<string>, key: string, value: T, limit: number) {
  if (seen.has(key) || list.length >= limit) return;
  seen.add(key);
  list.push(value);
}

/** Collects from `text` (wrapped lines already joined by the caller). */
export function extractText(text: string, opts: ExtractOptions = {}): Extracted {
  const limit = opts.limit ?? 40;
  const minWord = opts.minWord ?? 3;
  const src = text.replace(/\r/g, "");
  const urls: string[] = [], paths: PathHit[] = [], words: string[] = [];
  const seenU = new Set<string>(), seenP = new Set<string>(), seenW = new Set<string>();

  // newest first: walk the matches from the end
  const urlHits = [...src.matchAll(URL_RE)].reverse();
  let rest = src;
  for (const m of urlHits) {
    const raw = trimTrail(m[0]);
    if (!raw) continue;
    const url = /^www\./i.test(raw) ? `https://${raw}` : raw;
    pushUnique(urls, seenU, url, url, limit);
  }
  rest = src.replace(URL_RE, (m) => " ".repeat(m.length));

  for (const m of [...rest.matchAll(PATH_RE)].reverse()) {
    const p = trimTrail(m[1] !== undefined ? m[0].replace(/:\d+(?::\d+)?$/, "") : m[0]);
    if (p.length < 2 || p === "//") continue;
    const hit: PathHit = { path: p };
    if (m[1] !== undefined) hit.line = Number(m[1]);
    if (m[2] !== undefined) hit.col = Number(m[2]);
    pushUnique(paths, seenP, p, hit, limit);
  }
  rest = rest.replace(PATH_RE, (m) => " ".repeat(m.length));

  for (const m of [...rest.matchAll(WORD_RE)].reverse()) {
    const w = m[0].replace(/[-_]+$/, "");
    if (w.length < minWord || !/[A-Za-z]/.test(w)) continue;
    pushUnique(words, seenW, w, w, limit);
  }
  return { urls, paths, words };
}
