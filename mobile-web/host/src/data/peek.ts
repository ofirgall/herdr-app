/**
 * Agent peek (spec agent-insight): the shared model's `parsePeek` over the 512 KiB tail of the
 * transcript a terminal's `claude.transcript` label names. Local files only, read only.
 *
 * The label can be written by a paired phone, so the path is checked: absolute, a `.jsonl` file
 * inside a `projects` folder, no `..`. Anything else answers `no-transcript`.
 *
 *   GET /api/agents/:machine/:address/peek -> {available: true, ...facts} | {available: false, reason}
 *   reasons: "no-transcript" (no or unusable label), "remote" (a machine other than this one),
 *            "unreadable" (the file is gone and no relocated copy exists).
 */
import * as nodeFs from "node:fs/promises";
import { HttpError } from "../router.ts";
import { peek as model } from "./conventions.ts";
import type { DataContext } from "./features.ts";
import type { Lineage } from "./lineage.ts";

export const TEXT_MAX = 8000;
export const LABEL = "claude.transcript";

export type FsLike = Pick<typeof nodeFs, "stat" | "readdir" | "open" | "readFile">;

export interface PeekFacts {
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
  /** A text was cut to 8,000 characters. */
  truncated: boolean;
}

/** The label's path when it is a transcript we may read. */
export function transcriptPath(label: unknown): string | null {
  if (typeof label !== "string" || !label.startsWith("/") || !label.endsWith(".jsonl")) return null;
  const parts = label.split("/");
  if (parts.includes("..") || !parts.includes("projects")) return null;
  return label;
}

const cut = (s: string | null, flag: { v: boolean }): string | null => {
  if (s === null) return null;
  if (s.length <= TEXT_MAX) return s;
  flag.v = true;
  return s.slice(0, TEXT_MAX);
};

export interface Peeker {
  /** The file to read for a labeled path: itself, else the newest same-named file in a sibling project folder; null when neither exists. */
  resolve(path: string): Promise<string | null>;
  /** Facts of the transcript at `path` (already resolved); null when unreadable. Cached by (path, size, mtime); concurrent calls share one read. */
  facts(path: string): Promise<PeekFacts | null>;
}

export function makePeeker(deps: { fs?: FsLike } = {}): Peeker {
  const fs = deps.fs ?? nodeFs;
  const cache = new Map<string, { size: number; mtimeMs: number; facts: PeekFacts }>();
  const inflight = new Map<string, Promise<PeekFacts | null>>();

  async function resolve(path: string): Promise<string | null> {
    try { if ((await fs.stat(path)).isFile()) return path; } catch { /* moved */ }
    const i = path.lastIndexOf("/");
    const dir = path.slice(0, i);
    const projects = dir.slice(0, dir.lastIndexOf("/"));
    const file = path.slice(i + 1);
    const siblings: { path: string; mtimeMs: number }[] = [];
    let folders: string[] = [];
    try { folders = (await fs.readdir(projects)) as string[]; } catch { return null; }
    for (const f of folders) {
      const p = `${projects}/${f}/${file}`;
      try { const s = await fs.stat(p); if (s.isFile()) siblings.push({ path: p, mtimeMs: s.mtimeMs }); } catch { /* not there */ }
    }
    const found = model.relocatedTranscript(path, siblings) as string | null;
    return found && transcriptPath(found) ? found : null;
  }

  async function readTail(path: string, size: number): Promise<string> {
    const h = await fs.open(path, "r");
    try {
      const n = Math.min(size, model.PEEK_BYTES);
      const buf = Buffer.alloc(n);
      const { bytesRead } = await h.read(buf, 0, n, size - n);
      return buf.subarray(0, bytesRead).toString("utf8");
    } finally {
      await h.close();
    }
  }

  async function facts(path: string): Promise<PeekFacts | null> {
    let st;
    try { st = await fs.stat(path); } catch { return null; }
    const hit = cache.get(path);
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.facts;
    const id = `${path}\u0000${st.size}\u0000${st.mtimeMs}`;
    const running = inflight.get(id);
    if (running) return running;
    const p = (async (): Promise<PeekFacts | null> => {
      try {
        const text = await readTail(path, st.size);
        const f = model.parsePeek(text, st.size <= model.PEEK_BYTES);
        const flag = { v: false };
        const out: PeekFacts = {
          title: f.title ?? null,
          prompt: cut(f.prompt ? model.plain(f.prompt) : null, flag),
          reply: cut(f.reply ? model.plain(f.reply) : null, flag),
          recap: cut(f.recap ? model.plain(f.recap) : null, flag),
          model: f.model ?? null,
          modelName: model.modelName(f.model) ?? null,
          context: f.context ?? null,
          contextText: model.tokens(f.context) ?? null,
          cwd: f.cwd ?? null,
          branch: f.branch ?? null,
          replyAt: f.replyAt ?? null,
          recapAt: f.recapAt ?? null,
          truncated: flag.v,
        };
        cache.set(path, { size: st.size, mtimeMs: st.mtimeMs, facts: out });
        return out;
      } catch {
        return null;
      } finally {
        inflight.delete(id);
      }
    })();
    inflight.set(id, p);
    return p;
  }

  return { resolve, facts };
}

/** `GET /api/agents/:machine/:address/peek`. */
export function registerPeek(ctx: DataContext, peeker: Peeker, lineage: Lineage, now: () => number = Date.now): void {
  ctx.addRoute("GET", "/api/agents/:machine/:address/peek", async (req) => {
    const machine = req.params.machine!;
    const address = req.params.address!;
    if (machine !== ctx.exec.thisMachine) return { available: false, reason: "remote" };
    const t = ctx.host.core.lines?.live().find((x) => x.address === address);
    if (!t) throw new HttpError(404, `no terminal ${address}`);
    const path = transcriptPath(t.labels?.[LABEL]);
    if (!path) return { available: false, reason: "no-transcript" };
    const file = await peeker.resolve(path);
    const facts = file ? await peeker.facts(file) : null;
    if (!file || !facts) return { available: false, reason: "unreadable" };
    const id = file.slice(file.lastIndexOf("/") + 1, -".jsonl".length);
    const l = await lineage.of(id);
    return { available: true, machine, address, ...facts, readAt: now(), ...l };
  });
}
