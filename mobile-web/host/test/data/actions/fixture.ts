import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agent, block, type DemoMachine } from "../../../../app/src/demo/fake-core";
import { emptyMachine, tmpDir } from "../../helpers.ts";
import { dataHost, type DataHostOptions, type Script } from "../helpers.ts";

export const TRANSCRIPT_PARENT = "aaaaaaaa-0000-4000-8000-000000000001";

export interface Fixture {
  home: string;
  machine: DemoMachine;
  transcript: string;
}

/**
 * This computer: space `s2` (folder <home>/app) shows `t3` (a Claude chat, tab "main") and `t4` (a plain shell);
 * space `s3` (folder <home>/other) shows `t5` with an explicit `herdr.space` label. `devbox` is a remote machine
 * whose own document has space `r1` showing `t8`.
 */
export function fixture(): Fixture {
  const home = tmpDir("hh-");
  const transcript = join(home, ".claude", "projects", "-app", `${TRANSCRIPT_PARENT}.jsonl`);
  const machine = emptyMachine();
  machine.terminals.push(
    agent("t3", "claude-code", join(home, "app"), "idle", { labels: { "claude.transcript": transcript, "claude.cwd": join(home, "app") } }),
    agent("t4", "sh", join(home, "app"), "idle"),
    agent("t5", "claude-code", join(home, "other"), "idle", { labels: { "herdr.space": "s3" } }),
    agent("devbox/t8", "claude-code", "/home/dev/code", "idle"),
  );
  machine.spaces.push(
    { id: "s2", name: "app", folder: join(home, "app"), tabs: [{ id: "c1", name: "main", root: block("p1", "t3") }, { id: "c2", name: "7", root: block("p2", "t4") }] },
    { id: "s3", name: "other", folder: join(home, "other"), tabs: [{ id: "c3", name: "x", root: block("p3", "t5") }] },
  );
  machine.remotes = [{ name: "devbox", state: "connected", installed: [], spaces: [{ id: "r1", name: "code", folder: "/home/dev/code", tabs: [{ id: "rc1", name: "w", root: block("rp1", "t8") }] }] }];
  return { home, machine, transcript };
}

export const runScript: Script = () => ({ address: "t20" });

export async function actionHost(opts: DataHostOptions & { fx?: Fixture; settings?: Record<string, unknown> } = {}) {
  const fx = opts.fx ?? fixture();
  if (opts.settings) {
    mkdirSync(join(fx.home, ".config", "herdr-app"), { recursive: true });
    writeFileSync(join(fx.home, ".config", "herdr-app", "settings.json"), JSON.stringify(opts.settings));
  }
  const { fx: _f, settings: _s, ...rest } = opts;
  const h = await dataHost({ machine: fx.machine, env: { HOME: fx.home }, ...rest, scripts: { "terminal.run": runScript, ...(rest.scripts ?? {}) } });
  return { h, fx };
}

/** Every core method the host called, in order, minus the connection's own. */
export const methods = (h: Awaited<ReturnType<typeof dataHost>>): string[] => h.core.calls.map((c) => c.method).filter((m) => !["hello", "events.subscribe"].includes(m));
