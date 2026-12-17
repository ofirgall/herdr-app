/**
 * `POST /api/actions/new-space` (design D5, spec host-actions "New space"): the shared new-space plan of
 * `{folder, tile, task?, branch?, name?, tab?, parent?}`.
 *   space  -> the tile's terminal at once, labeled as a new space (or a new tab of the space already showing
 *             the folder); answers `{terminal, space}`;
 *   select -> `{focus, space}` (the branch's space is open);
 *   ez     -> `ez --on-create none session new … --json --background` on this computer (no EZ_HERDR_BACKEND, so ez's
 *             herdr plugin never opens a second space), recorded in data-creates.json with the minted space id;
 *             answers `{creating, space}`; creates.ts starts the terminal when the job is done;
 *   add    -> `ez add`, then the ez step.
 * A branch on a remote machine is a 400. Nothing here sets `herdr.placed`, writes a document or asks for focus.
 */
import { statSync } from "node:fs";
import { HttpError, reply } from "../../router.ts";
import { ez, newAdoptionId, newSpace, worktrees } from "../conventions.ts";
import { EzUnavailable, runEz } from "../ez.ts";
import type { DataContext, DataFeature } from "../features.ts";
import { makeLayouts } from "../git.ts";
import { actionsOf, parseBody, place, tileCommand } from "./common.ts";
import { createsOf } from "./creates.ts";

const EZ_TIMEOUT_MS = 60_000;

/** The job id `ez session new --background --json` reports, whichever of its usual fields carries it. */
export function jobIdOf(stdout: string): string | null {
  const parse = (s: string): unknown => { try { return JSON.parse(s); } catch { return undefined; } };
  let v = parse(stdout.trim());
  if (v === undefined) for (const line of stdout.split("\n")) { v = parse(line.trim()); if (v && typeof v === "object") break; }
  const o = v as Record<string, any> | undefined;
  if (!o || typeof o !== "object") return null;
  for (const c of [o.id, o.job_id, o.jobId, o.job?.id, typeof o.job === "string" ? o.job : undefined]) if (typeof c === "string" && c) return c;
  return null;
}

/** Runs ez here with a working folder (`runEz` has none). Throws `EzUnavailable`. */
async function ezIn(ctx: DataContext, args: string[], cwd: string) {
  const tool = await ctx.tools.get("ez");
  if (tool.state !== "available" || !tool.path) throw new EzUnavailable(tool.hint ?? "ez is not available on this computer.");
  const r = await ctx.exec.exec([tool.path, "--no-color", ...args], { cwd, timeoutMs: EZ_TIMEOUT_MS });
  if (r.code === null && r.error === "ENOENT") { ctx.tools.invalidate("ez"); throw new EzUnavailable("ez could not be started."); }
  return r;
}

const unavailableEz = (e: unknown) => reply(503, { error: (e as Error).message, unavailable: "ez" });

export const newSpaceFeature: DataFeature = (ctx) => {
  const actions = actionsOf(ctx);
  const creates = createsOf(ctx);
  const layouts = makeLayouts(ctx);
  const userHome = ctx.host.env.HOME || "";
  ctx.addAction("new-space");

  /** Whether `folder` is a directory on that machine. */
  async function isDir(on: string | undefined, folder: string): Promise<boolean> {
    if (on) return (await ctx.exec.exec(["test", "-d", folder], { machine: on, timeoutMs: 15_000 })).code === 0;
    try { return statSync(folder).isDirectory(); } catch { return false; }
  }

  async function repoIdOf(path: string): Promise<{ id: string | null; ok: boolean }> {
    try {
      const r = await runEz(ctx, ez.repoArgs());
      if (r.code !== 0) return { id: null, ok: true };
      const repo = ez.parseRepos(r.stdout).find((x: any) => String(x.path ?? "").replace(/\/+$/, "") === path.replace(/\/+$/, ""));
      return { id: (repo?.id as string | undefined) ?? null, ok: true };
    } catch (e) {
      if (e instanceof EzUnavailable) return { id: null, ok: false };
      throw e;
    }
  }

  ctx.addRoute("POST", "/api/actions/new-space", async (req) => {
    const b = parseBody(req.body, { required: ["requestId", "folder", "tile"], optional: ["machine", "task", "branch", "name", "tab", "parent"] });
    return actions.once(req, b.requestId!, async () => {
      const on = await ctx.exec.resolve(b.machine);
      const branch = b.branch?.trim() || null;
      if (branch && on) throw new HttpError(400, "New branches are made on this computer only.");
      if (branch) { const bad = newSpace.branchError(branch); if (bad) throw new HttpError(400, bad); }

      const home = on ? ((await ctx.tools.machine(on).catch(() => null))?.home ?? "") : userHome;
      const typed = newSpace.typedPath(b.folder!, home);
      if (!typed) throw new HttpError(400, "Choose a folder: a full path that starts with / or ~.");
      const folder = newSpace.trimSlash(typed) || "/";
      if (!(await isDir(on, folder))) throw new HttpError(400, `That folder does not exist${on ? ` on ${on}` : ""}.`);

      const tile = await actions.tile(on, b.tile!);
      const argv = tileCommand(tile, b.task); // refuses a task the tile cannot take, with the shared text

      const machines = on ? await ctx.exec.machines() : [];
      const connected = !on || machines.find((m) => m.name === on)?.state === "connected";

      // What the plan needs to know about a branch: the repository, its checkouts and spaces, and whether ez has it.
      let repo: { main: string; registered: boolean; id: string | null } | null = null;
      let existing: { checkout: string | null; space: string | null } | null = null;
      let ezOk = true;
      let repoId: string | null = null;
      if (branch) {
        const list = await ctx.exec.exec(["git", "-C", folder, ...worktrees.worktreeListArgs()], { timeoutMs: 15_000 });
        const all = list.code === 0 ? (worktrees.checkouts(list.stdout, "") as { path: string; branch: string | null; main: boolean }[]) : [];
        if (all.length) {
          const main = all[0]!.path;
          const found = await repoIdOf(main);
          ezOk = found.ok;
          repo = { main, registered: !!found.id, id: found.id };
          const checkout = all.find((c) => c.branch === branch)?.path ?? null;
          if (checkout) {
            let space: string | null = null;
            try {
              const view = await layouts.read(undefined);
              space = (worktrees.spaceOf(checkout, all, null, view.spaces as { id: string }[], view.panes) as { id: string } | null)?.id ?? null;
            } catch { /* no layout: no space shown */ }
            existing = { checkout, space };
          }
        }
      } else if (!on) {
        const found = await repoIdOf(folder);
        repoId = found.id;
      }

      const planned = newSpace.plan(
        { tile, folder, machine: on ?? "", name: b.name ?? "", tab: b.tab ?? "", task: b.task ?? "", background: false, branch, repo, existing, repoId },
        { connected, ez: ezOk, onCreate: "none" },
      ) as any;
      if (planned.error) throw new HttpError(connected ? 400 : 503, planned.error);

      // The ez background create, for `ez` directly or after `add`.
      const startCreate = async (step: any) => {
        let r;
        try { r = await ezIn(ctx, [...step.args, "--background"], step.cwd); } catch (e) { if (e instanceof EzUnavailable) return unavailableEz(e); throw e; }
        if (r.code !== 0) throw new HttpError(502, ez.ezError(r.stderr || r.error, "ez session new"));
        const jobId = jobIdOf(r.stdout);
        const space = newAdoptionId();
        const id = jobId ?? `c-${newAdoptionId()}`;
        creates.add({
          id, jobId, repoPath: step.cwd, branch: branch!, tile: b.tile!, argv,
          ...(b.task ? { task: b.task } : {}), ...(b.name ? { name: b.name } : {}), ...(b.tab ? { tab: b.tab } : {}), ...(b.parent ? { parent: b.parent } : {}),
          space, device: req.device?.id ?? null, at: Date.now(),
        });
        return { creating: id, space };
      };

      switch (planned.kind) {
        case "select":
          return { focus: planned.id, space: planned.id };
        case "space": {
          const target = planned.args.folder as string;
          const joined = await actions.spaceShowing(on, target);
          const placed = place({ space: joined, ...(b.name ? { spaceName: b.name } : {}), ...(b.tab ? { tabName: b.tab } : {}), ...(b.parent ? { parent: b.parent } : {}) });
          const terminal = await actions.runTerminal({ argv, cwd: target, labels: placed.labels, ...(on ? { machine: on } : {}) });
          if (planned.touch) void ezIn(ctx, ez.touchArgs(planned.touch), target).catch(() => {}); // best effort, as the desktop does
          return { terminal, space: placed.space };
        }
        case "ez":
          return startCreate(planned);
        case "add": {
          let added;
          try { added = await ezIn(ctx, planned.args, planned.cwd); } catch (e) { if (e instanceof EzUnavailable) return unavailableEz(e); throw e; }
          if (added.code !== 0) throw new HttpError(502, ez.ezError(added.stderr || added.error, "ez add"));
          return startCreate(planned.next);
        }
        default:
          return reply(503, { error: "ez is not available on this computer, so a new branch can't be made from here.", unavailable: "ez" });
      }
    });
  });
};
