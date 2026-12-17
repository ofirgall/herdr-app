/**
 * `POST /api/actions/fork` (design D5, spec host-actions "Fork a Claude chat as a tab"): the shared
 * fork argv with a new session id, run beside the parent as a new tab named from the shared fork
 * naming. Tab only: there is no split. This computer's terminals only. The forks record is written
 * by the SessionStart hook, from HERDR_FORKED_FROM.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { launchArgv, type TerminalRecord } from "../../../../app/src/core";
import type { Host } from "../../host.ts";
import { HttpError, reply } from "../../router.ts";
import { fork, resume } from "../conventions.ts";
import type { DataFeature } from "../features.ts";
import { actionsOf, parseBody, place } from "./common.ts";

export const FORK_WAIT_MS = 30_000;
/** The mod waits this long after the fork's label shows before it types, for the prompt to take input. */
export const PROMPT_WAIT_MS = 1500;
/** The core method that pastes text into a terminal and presses Enter. */
export const SEND_METHOD = "terminal.send";
const TIMEOUT = "The fork did not start within 30 s: its message was not sent";

class ForkTimeout extends Error {
  constructor(readonly terminal: string | null) { super(TIMEOUT); }
}

/** This computer's `claude-sessions.tsv` modes; a missing file means none recorded. */
function modesOf(host: Host): Map<string, string> {
  const state = host.env.XDG_STATE_HOME || (host.env.HOME ? join(host.env.HOME, ".local", "state") : "");
  if (!state) return new Map();
  try { return resume.parseModes(readFileSync(resume.sessionsFile(state), "utf8")); } catch { return new Map(); }
}

/** The terminal whose `claude.transcript` label names the fork's session, within `ms`; null on timeout. */
function waitForChild(host: Host, child: string, ms: number): Promise<TerminalRecord | null> {
  const find = () => host.core.lines?.live().find((t) => String(t.labels?.["claude.transcript"] ?? "").endsWith(`/${child}.jsonl`)) ?? null;
  return new Promise((resolve) => {
    const now = find();
    if (now) return resolve(now);
    let off = () => {};
    const timer = setTimeout(() => { off(); resolve(null); }, ms);
    off = host.core.onEvents(() => {
      const hit = find();
      if (!hit) return;
      clearTimeout(timer);
      off();
      resolve(hit);
    });
  });
}

export interface ForkOptions {
  /** How long to wait for the fork's transcript label (30 s). Tests shorten it. */
  waitMs?: number;
  /** The pause before the message is typed (1.5 s). */
  promptWaitMs?: number;
}

export const forkFeatureWith = (opts: ForkOptions = {}): DataFeature => (ctx) => {
  const waitMs = opts.waitMs ?? FORK_WAIT_MS;
  const promptWaitMs = opts.promptWaitMs ?? PROMPT_WAIT_MS;
  const actions = actionsOf(ctx);
  const { host } = ctx;
  ctx.addAction("fork");
  ctx.addRoute("POST", "/api/actions/fork", async (req) => {
    const b = parseBody(req.body, { required: ["requestId", "address"], optional: ["machine", "message"] });
    try {
      return await actions.once(req, b.requestId!, async () => {
        if (await ctx.exec.resolve(b.machine)) throw new HttpError(400, "Forks work for this computer's terminals only.");
        const parent = await actions.terminal(b.machine, b.address!);
        const transcript = parent.record.labels?.["claude.transcript"];
        if (!transcript) throw new HttpError(409, "No Claude chat to fork here");
        const child = randomUUID();
        const modes = modesOf(host);
        const message = b.message?.trim() || null;
        const argv = fork.forkArgv(transcript, { child, message, modes, home: host.env.HOME ?? "", inherit: [] });
        if (!argv) throw new HttpError(409, `No session in ${transcript}`);
        if (!parent.space) throw new HttpError(409, "That terminal is not in a space yet.");
        const folder = fork.sessionFolder(transcript, [parent.record.labels?.["claude.cwd"], parent.record.foreground?.cwd, parent.record.cwd]) ?? undefined;
        const placed = place({ space: parent.space, tabName: fork.forkName(parent.tabName ?? "") });
        const terminal = await actions.runTerminal({ argv: launchArgv(argv), ...(folder ? { cwd: folder } : {}), labels: placed.labels });
        const seen = await waitForChild(host, child, waitMs);
        if (!seen) throw new ForkTimeout(terminal);
        // A sidekick fork's message can't ride kv's arguments: it is typed in once the fork runs.
        if (message && fork.isSidekick(fork.sessionId(transcript), modes)) {
          await new Promise((r) => setTimeout(r, promptWaitMs));
          try { await host.core.call(SEND_METHOD, { terminal: seen.address, text: message }); } catch (e) { host.log(`fork: sending the message: ${(e as Error).message}`); }
        }
        return { terminal: seen.address, session: child, space: placed.space };
      });
    } catch (e) {
      if (e instanceof ForkTimeout) return reply(504, { error: e.message, ...(e.terminal ? { terminal: e.terminal } : {}) });
      throw e;
    }
  });
};

export const forkFeature: DataFeature = forkFeatureWith();
