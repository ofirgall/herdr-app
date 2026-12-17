/**
 * ez projects and branches (spec project-data "ez projects and branches"), on this computer only:
 *   GET /api/projects                 -> {repos, workspaces}   (ez's order, most recently used first)
 *   GET /api/projects/branches?repo=  -> {branches: [{name, open, checkout, origin, current, isDefault, committedAt}]}
 * `open` = ez has a session for the branch, `checkout` = its folder (null: none), `origin` = only on origin.
 * Recent branches first, at most BRANCH_LIMIT.
 * ez missing, too old or broken answers 503 `{error, unavailable: "ez"}` (the tool's hint); every other route keeps working.
 * `runEz` is shared with ez-jobs.ts.
 */
import { HttpError, reply } from "../router.ts";
import { ez } from "./conventions.ts";
import type { DataContext } from "./features.ts";
import type { ExecResult } from "./exec.ts";

export const BRANCH_LIMIT = 50;
const EZ_TIMEOUT_MS = 20_000;

export class EzUnavailable extends Error {
  constructor(message: string) { super(message); this.name = "EzUnavailable"; }
}

/** Runs `ez --no-color <args>` here. Throws `EzUnavailable` when ez cannot be used (not installed, too old, would not start). */
export async function runEz(ctx: DataContext, args: string[], timeoutMs = EZ_TIMEOUT_MS): Promise<ExecResult> {
  const tool = await ctx.tools.get("ez");
  if (tool.state !== "available" || !tool.path) throw new EzUnavailable(tool.hint ?? "ez is not available on this computer.");
  const r = await ctx.exec.exec([tool.path, "--no-color", ...args], { timeoutMs });
  if (r.code === null && r.error === "ENOENT") {
    ctx.tools.invalidate("ez");
    throw new EzUnavailable("ez could not be started.");
  }
  return r;
}

const unavailable = (e: unknown) => reply(503, { error: (e as Error).message, unavailable: "ez" });

export function ezFeature(ctx: DataContext): void {
  ctx.addRoute("GET", "/api/projects", async () => {
    try {
      const [repos, workspaces] = await Promise.all([runEz(ctx, ez.repoArgs()), runEz(ctx, ez.workspaceArgs())]);
      if (repos.code !== 0) throw new HttpError(502, ez.ezError(repos.stderr || repos.error, "ez repo list"));
      const parsed = ez.parseRepos(repos.stdout);
      const bad = ez.parseError(parsed);
      if (bad) throw new HttpError(502, bad);
      // An ez without `workspace list` still has repos.
      const ws = workspaces.code === 0 ? ez.parseWorkspace(workspaces.stdout) : [];
      return { repos: [...parsed], workspaces: [...ws] };
    } catch (e) {
      if (e instanceof EzUnavailable) return unavailable(e);
      throw e;
    }
  });

  ctx.addRoute("GET", "/api/projects/branches", async (req) => {
    const repo = req.query.get("repo") ?? "";
    if (!repo.trim() || repo.startsWith("-") || repo.includes("\0")) throw new HttpError(400, "expected ?repo=<repo id>");
    try {
      const r = await runEz(ctx, ez.branchArgs(repo));
      if (r.code !== 0) throw new HttpError(502, ez.ezError(r.stderr || r.error, "ez repo branches"));
      const parsed = ez.parseBranches(r.stdout);
      const bad = ez.parseError(parsed);
      if (bad) throw new HttpError(502, bad);
      const recent = [...parsed].sort((a, b) => (b.committed_at ?? "").localeCompare(a.committed_at ?? ""));
      return {
        branches: recent.slice(0, BRANCH_LIMIT).map((b) => ({
          name: b.name, open: b.session !== null, checkout: b.checkout, origin: b.remote_only,
          current: b.current, isDefault: b.is_default, committedAt: b.committed_at,
        })),
      };
    } catch (e) {
      if (e instanceof EzUnavailable) return unavailable(e);
      throw e;
    }
  });
}
