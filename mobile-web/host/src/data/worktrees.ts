/**
 * Checkouts of a repository (spec project-data "Checkouts of a repository"):
 *   GET /api/worktrees?machine=&folder= -> {repo: {main, top} | null, worktrees: [Worktree], more}
 *   Worktree = {path, branch | null, main, locked, lastCommitAt | null, space | null}
 * Read with `git worktree list --porcelain` and `git for-each-ref` through the exec seam (this computer, or a
 * remote machine through `machine.exec`). The main checkout is first, then the most recently committed. `repo.main`
 * is the main checkout, `repo.top` the checkout holding `folder`. `lastCommitAt` is the branch's last commit in ms
 * since the epoch (null: detached or unknown). `space` is the space id of that machine's layout showing the checkout
 * (`worktrees.spaceOf`). At most 50 are listed; `more` counts the rest. A folder outside git answers
 * `{repo: null, worktrees: [], more: 0}`.
 */
import { HttpError, reply } from "../router.ts";
import { worktrees } from "./conventions.ts";
import type { DataContext } from "./features.ts";
import { makeLayouts, type LayoutView } from "./git.ts";
import type { ExecResult } from "./exec.ts";

export const WORKTREE_LIMIT = 50;
const NOT_GIT = /not a git repository|cannot change to|no such file or directory/i;

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir === "/" ? "/" : `${dir}/`);

export function worktreesFeature(ctx: DataContext): void {
  const layouts = makeLayouts(ctx);

  ctx.addRoute("GET", "/api/worktrees", async (req) => {
    const folder = req.query.get("folder") ?? "";
    if (!folder || folder.includes("\0")) throw new HttpError(400, "expected ?folder=<path>");
    const machine = await ctx.exec.resolve(req.query.get("machine"));
    const git = (args: string[]): Promise<ExecResult> => ctx.exec.exec(["git", "-C", folder, ...args], { ...(machine ? { machine } : {}), timeoutMs: 15_000 });
    const [list, commits] = await Promise.all([git(worktrees.worktreeListArgs()), git(worktrees.lastCommitArgs())]);

    if (list.code !== 0) {
      if (list.code !== null && !list.error && NOT_GIT.test(list.stderr)) return { repo: null, worktrees: [], more: 0 };
      const why = list.error || list.stderr.trim().split("\n")[0] || `git exited ${list.code}`;
      return reply(503, machine
        ? { error: `${machine} did not answer: ${why}`, unavailable: "machine", machine }
        : { error: `git did not answer: ${why}`, unavailable: "git" });
    }

    const all = worktrees.checkouts(list.stdout, commits.code === 0 ? commits.stdout : "");
    if (!all.length) return { repo: null, worktrees: [], more: 0 };

    let view: LayoutView = { spaces: [], panes: [] };
    try { view = await layouts.read(machine); } catch { /* no layout (core away): no spaces shown */ }

    const norm = (p: string) => p.replace(/\\/g, "/");
    const top = all.filter((c) => inside(norm(folder), norm(c.path))).sort((a, b) => b.path.length - a.path.length)[0];
    const shown = all.slice(0, WORKTREE_LIMIT).map((c) => ({
      path: c.path,
      branch: c.branch,
      main: c.main,
      locked: c.locked,
      lastCommitAt: c.at > 0 ? c.at * 1000 : null,
      space: worktrees.spaceOf(c.path, all, machine ?? null, view.spaces as { id: string }[], view.panes)?.id ?? null,
    }));
    return { repo: { main: all[0]!.path, top: (top ?? all[0]!).path }, worktrees: shown, more: Math.max(0, all.length - shown.length) };
  });
}
