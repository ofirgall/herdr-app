/**
 * Fork lineage (spec agent-insight): `claude-forks.tsv` read again only when its mtime changes,
 * then the shared `lineageOf` / `linkLabel`. A link's `terminal` is the local terminal that runs
 * that session (from core records), else null. Read only.
 */
import * as nodeFs from "node:fs/promises";
import type { TerminalRecord } from "../../../app/src/core";
import { lineage as model } from "./conventions.ts";

export interface Link { id: string; label: string; terminal: string | null }
export interface LineageView { forkedFrom: Link | null; forks: Link[]; more: number }

export interface LineageDeps {
  /** The forks record's path (`forksFile(<state>)`). */
  file: () => string;
  /** Live terminals of this computer. */
  terminals: () => readonly TerminalRecord[];
  /** Title and prompt of a linked chat's transcript, for the label; null when unknown. */
  peek?: (transcript: string) => Promise<{ title?: string | null; prompt?: string | null } | null>;
  fs?: Pick<typeof nodeFs, "stat" | "readFile">;
}

export interface Lineage {
  of(id: string): Promise<LineageView>;
  /** Parent (0/1) and total forks, without labels. */
  counts(id: string): Promise<{ parent: number; forks: number }>;
  /** How many times the file was read (tests). */
  readonly reads: number;
}

export function makeLineage(deps: LineageDeps): Lineage {
  const fs = deps.fs ?? nodeFs;
  let rows: any[] = [];
  let seen: { path: string; mtimeMs: number; size: number } | null = null;
  let reads = 0;

  async function load(): Promise<any[]> {
    const path = deps.file();
    let st;
    try { st = await fs.stat(path); } catch { seen = null; return (rows = []); }
    if (seen && seen.path === path && seen.mtimeMs === st.mtimeMs && seen.size === st.size) return rows;
    try {
      reads++;
      rows = model.parseForks(await fs.readFile(path, "utf8"));
      seen = { path, mtimeMs: st.mtimeMs, size: st.size };
    } catch { /* keep the last rows */ }
    return rows;
  }

  const terminalOf = (id: string): string | null => {
    const live = deps.terminals().filter((t) => !t.address.includes("/"));
    const t = live.find((x) => model.isRunning(id, [x]));
    return t ? t.address : null;
  };

  async function link(id: string, transcript: string | null): Promise<Link> {
    let p = null;
    if (transcript && deps.peek) { try { p = await deps.peek(transcript); } catch { p = null; } }
    return { id, label: model.linkLabel(id, p), terminal: terminalOf(id) };
  }

  return {
    get reads() { return reads; },
    async counts(id) {
      const l = model.lineageOf(await load(), id);
      return { parent: l.parent ? 1 : 0, forks: l.forks.length + l.more };
    },
    async of(id) {
      const l = model.lineageOf(await load(), id);
      return {
        forkedFrom: l.parent ? await link(l.parent.id, l.parent.transcript) : null,
        forks: await Promise.all(l.forks.map((f: { id: string; transcript: string | null }) => link(f.id, f.transcript))),
        more: l.more,
      };
    },
  };
}
