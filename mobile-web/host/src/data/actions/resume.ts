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
 */
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix } from "node:path";
import { launchArgv, type TerminalRecord } from "../../../../app/src/core";
import { HttpError } from "../../router.ts";
import { resume } from "../conventions.ts";
import { chatsCache } from "../chats.ts";
import type { DataFeature } from "../features.ts";
import { actionsOf, parseBody, place } from "./common.ts";

/** The core's records name a remote terminal by its `machine/tN` address; the shared plan wants `machine` on the record. */
const withMachine = (t: TerminalRecord): TerminalRecord & { machine: string | null } => {
  const slash = t.address.indexOf("/");
  return { ...t, machine: slash > 0 ? t.address.slice(0, slash) : null };
};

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

  ctx.addRoute("POST", "/api/actions/resume", async (req) => {
    const b = parseBody(req.body, { required: ["requestId", "machine", "id"], optional: ["folder"] });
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
      const dirOk = directory ? await isDir(on, directory) : false;

      const planned = resume.plan(
        { ...session, directory },
        { terminals: (host.core.lines?.live() ?? []).map(withMachine), modes: await modesOf(on, stateDir), folderExists: (d: string) => d === directory && dirOk, home, machine: on ?? null },
      ) as { focus?: string; folder?: string; argv?: string[] } | null;
      if (!planned) throw new HttpError(409, `fr has no resume command for ${session.agent ?? "this chat"}`);
      if (planned.focus) return { machine, focus: planned.focus };

      const folder = planned.folder!;
      const joined = await actions.spaceShowing(on, folder);
      const placed = place({ space: joined });
      const terminal = await actions.runTerminal({ argv: launchArgv(planned.argv!), cwd: folder, labels: placed.labels, ...(on ? { machine: on } : {}) });
      return { machine, terminal, space: placed.space };
    });
  });
};
