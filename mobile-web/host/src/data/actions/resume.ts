/**
 * `POST /api/actions/resume` (design D5 "Resume", D3b; spec host-actions "Resume a past chat"):
 * `{requestId, machine, id, folder?}` for a session of a recent search (`chatsCache`, 404 when absent).
 * It always runs on the chat's machine (`machine`): the shared resume plan gets that machine's terminals, its
 * `claude-sessions.tsv` modes (fs here, `file.read {on}` remotely), its home and a `folderExists` over that
 * machine (fs here, `machine.exec ["test","-d",…]` remotely).
 *   a chat already running there -> `{machine, focus}`
 *   otherwise `terminal.run` (with `on` for a remote machine), labeled as a new space, or as a tab of the space
 *   that already shows the folder -> `{machine, terminal, space}`
 * No resume command -> 409. A requested `folder` must exist under that machine's home (400).
 *
 * A chat whose folder is gone and was a worktree (`.ez/<repo>/<branch>`, `.claude/worktrees/<x>`):
 *   `GET /api/chats/worktree?machine&id` -> `{machine, id, folder, gone, plan}`: `plan` is the shared
 *     `resume.worktreePlan` (where the branch can point: local branch, its remote, a new branch from the default
 *     branch, another ref), or null when the folder is no known worktree or nothing is gone;
 *   `POST /api/actions/resume` with `worktree` (a choice id) and, for "ref", `ref`: recreates the worktree first
 *     (`resume.worktreeArgs`, run on the chat's machine; a failure is a 409 with git's message and nothing is
 *     resumed), then resumes in it, as a new space nested under the repo's space.
 */
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix } from "node:path";
import { launchArgv } from "../../../../app/src/core";
import { HttpError } from "../../router.ts";
import { withMachine } from "../address.ts";
import { ez as ezModel, resume, worktrees } from "../conventions.ts";
import { chatsCache } from "../chats.ts";
import type { DataFeature } from "../features.ts";
import { actionsOf, parseBody, place } from "./common.ts";

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir === "/" ? "/" : `${dir.replace(/\/+$/, "")}/`);

export const resumeFeature: DataFeature = (ctx) => {
  const { host, exec, tools } = ctx;
  const actions = actionsOf(ctx);
  ctx.addAction("resume");

  async function isDir(on: string | undefined, folder: string): Promise<boolean> {
    if (on) return (await exec.exec(["test", "-d", folder], { machine: on, timeoutMs: 15_000 })).code === 0;
    try { return statSync(folder).isDirectory(); } catch { return false; }
  }

  /** The machine's home and state folder: this computer's from the environment, a remote machine's asked of it. */
  async function envOf(on: string | undefined): Promise<{ home: string; stateDir: string }> {
    if (!on) {
      const home = host.env.HOME || homedir();
      return { home, stateDir: host.env.XDG_STATE_HOME || join(home, ".local", "state") };
    }
    const env = await tools.machine(on).catch(() => null);
    if (!env) throw new HttpError(503, `${on} did not answer: its home folder is unknown.`);
    return env;
  }

  async function modesOf(on: string | undefined, stateDir: string): Promise<Map<string, string>> {
    const path = resume.sessionsFile(stateDir);
    try {
      const text = on ? await exec.readRemoteFile(on, path) : readFileSync(path, "utf8");
      return resume.parseModes(text ?? "");
    } catch { return new Map(); } // a missing file means no modes recorded, as on the desktop
  }

  /** The worktree plan of a chat whose folder is gone; null when the folder exists or was no known worktree. */
  async function worktreePlanOf(on: string | undefined, machine: string, session: Record<string, any>) {
    const folder = typeof session.directory === "string" ? session.directory : "";
    if (!folder || (await isDir(on, folder))) return { folder, gone: false, plan: null as any };
    const known = worktrees.goneWorktree(folder);
    if (!known) return { folder, gone: true, plan: null as any };
    const git = (args: string[]) => exec.exec(["git", "-C", known.repo, ...args], { ...(on ? { machine: on } : {}), timeoutMs: 15_000 });
    const [refs, top] = await Promise.all([git(resume.branchRefsArgs()), git(["rev-parse", "--is-inside-work-tree"])]);
    if (top.code !== 0) throw new HttpError(409, `The repository ${known.repo} is not there on ${machine}, so ${folder} can't be recreated.`);
    // ez makes its own layout, and has to know the repo first.
    let ezOn = false;
    let registered = true;
    if (known.layout === "ez") {
      try {
        const tool = await tools.get("ez", on);
        if (tool.state === "available" && tool.path) {
          ezOn = true;
          const list = await exec.exec([tool.path, "--no-color", ...ezModel.repoArgs()], { ...(on ? { machine: on } : {}), timeoutMs: 15_000 });
          registered = list.code === 0 && (ezModel.parseRepos(list.stdout) as { path: string }[]).some((r) => r.path === known.repo);
        }
      } catch { ezOn = false; }
    }
    const plan = resume.worktreePlan({ folder, refs: refs.stdout, defaultBranch: null, repo: known.repo, ez: ezOn, registered });
    return { folder, gone: true, plan };
  }

  ctx.addRoute("GET", "/api/chats/worktree", async (req) => {
    const id = req.query.get("id") ?? "";
    if (!id) throw new HttpError(400, "expected ?id=<session id>");
    const on = await exec.resolve(req.query.get("machine"));
    const machine = on ?? exec.thisMachine;
    const row = chatsCache.get(machine, id);
    if (!row) throw new HttpError(404, "that chat is not in the recent results; search again");
    return { machine, id, ...(await worktreePlanOf(on, machine, row as Record<string, any>)) };
  });

  ctx.addRoute("POST", "/api/actions/resume", async (req) => {
    const b = parseBody(req.body, { required: ["requestId", "machine", "id"], optional: ["folder", "worktree", "ref"] });
    return actions.once(req, b.requestId!, async () => {
      const on = await exec.resolve(b.machine);
      const machine = on ?? exec.thisMachine;
      const row = chatsCache.get(machine, b.id!);
      if (!row) throw new HttpError(404, "that chat is not in the recent results; search again");
      const session = row as Record<string, any>;
      if (!Array.isArray(session.resume_command) || !session.resume_command.length) {
        throw new HttpError(409, `fr has no resume command for ${session.agent ?? "this chat"}`);
      }

      const { home, stateDir } = await envOf(on);
      let directory: string | undefined = typeof session.directory === "string" ? session.directory : undefined;
      if (b.folder) {
        const folder = posix.normalize(b.folder);
        if (!folder.startsWith("/") || !inside(folder, home)) throw new HttpError(400, `That folder is not under ${machine}'s home.`);
        if (!(await isDir(on, folder))) throw new HttpError(400, `That folder does not exist on ${machine}.`);
        directory = folder;
      }
      let dirOk = directory ? await isDir(on, directory) : false;
      let parent: string | undefined;
      if (b.worktree) {
        // Recreate the deleted worktree where the person chose, then resume in it.
        const gone = await worktreePlanOf(on, machine, session);
        if (!gone.plan) throw new HttpError(409, gone.gone ? `${gone.folder} was not a worktree of a known repository.` : `${gone.folder} exists: nothing to recreate.`);
        const cmd = resume.worktreeArgs(gone.plan, b.worktree, b.ref ?? "") as { cmd: string; args: string[]; cwd: string; before?: { cmd: string; args: string[]; cwd: string } } | { error: string };
        if ("error" in cmd) throw new HttpError(400, cmd.error);
        for (const step of [cmd.before, cmd].filter((x): x is NonNullable<typeof x> => !!x)) {
          let program = step.cmd;
          if (program === "ez") {
            const tool = await tools.get("ez", on);
            if (tool.state !== "available" || !tool.path) throw new HttpError(409, tool.hint ?? "ez is not available.");
            program = tool.path;
          }
          const r = await exec.exec([program, ...step.args], { ...(on ? { machine: on } : {}), cwd: step.cwd, timeoutMs: 60_000 });
          if (r.code !== 0) throw new HttpError(409, `Could not recreate ${gone.plan.root}: ${(r.stderr || r.error || `${step.cmd} exited ${r.code}`).trim().split("\n").slice(-2).join(" ")}`);
        }
        const root: string = gone.plan.root;
        directory = root;
        if (!(await isDir(on, root))) throw new HttpError(409, `${root} was not created.`);
        dirOk = true;
        parent = (await actions.spaceShowing(on, gone.plan.repo)) ?? undefined;
      }

      const planned = resume.plan(
        { ...session, directory },
        { terminals: (host.core.lines?.live() ?? []).map(withMachine), modes: await modesOf(on, stateDir), folderExists: (d: string) => d === directory && dirOk, home, machine: on ?? null },
      ) as { focus?: string; folder?: string; argv?: string[] } | null;
      if (!planned) throw new HttpError(409, `fr has no resume command for ${session.agent ?? "this chat"}`);
      if (planned.focus) return { machine, focus: planned.focus };

      const folder = planned.folder!;
      const joined = await actions.spaceShowing(on, folder);
      const placed = place({ space: joined, ...(parent && !joined ? { parent } : {}) });
      const terminal = await actions.runTerminal({ argv: launchArgv(planned.argv!), cwd: folder, labels: placed.labels, ...(on ? { machine: on } : {}) });
      return { machine, terminal, space: placed.space };
    });
  });
};
