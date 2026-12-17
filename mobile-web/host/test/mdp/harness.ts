import { agent } from "../../../app/src/demo/fake-core";
import { makeMdpFeature, mdpFeature } from "../../src/mdp/index.ts";
import type { CommandRunner } from "../../src/runner.ts";
import type { SpawnFn } from "../../src/spawn-transport.ts";
import { dataHost, execScript, type DataHostHarness } from "../data/helpers.ts";
import { StubDaemon } from "./stub.ts";

export const claude = (address: string, id: string | null, o: Record<string, unknown> = {}) =>
  agent(address, "claude-code", "/work/app", "working", { ...(id ? { session: { agent: "claude", id } } : {}), ...o });

export interface MdpHarnessOptions {
  /** This computer's daemon (a function: whichever is current, for a restart); null: `mdp` is not installed here. */
  daemon?: StubDaemon | null | (() => StubDaemon | null);
  /** What `mdp daemon --ensure` does instead: an exit code and stderr (a daemon that cannot start). */
  ensureFails?: { code: number; stderr: string };
  pollMs?: number;
  /** `devbox`'s daemon; none: `mdp` is not installed there. */
  remote?: StubDaemon | null;
  terminals?: ReturnType<typeof agent>[];
  spawn?: SpawnFn;
  features?: Parameters<typeof dataHost>[0] extends infer O ? (O extends { features?: infer F } ? F : never) : never;
}

/** A host with the viewer module, a paired phone, local terminals and a remote machine `devbox`. */
export async function mdpHost(o: MdpHarnessOptions = {}): Promise<DataHostHarness & { call: (path: string, init?: RequestInit) => Promise<Response> }> {
  const current = () => (typeof o.daemon === "function" ? o.daemon() : o.daemon ?? null);
  const runner: CommandRunner = async (cmd, args) => {
    if (cmd !== "mdp" || args.join(" ").split(" --run-dir")[0] !== "daemon --ensure") return { code: null, stdout: "", stderr: "", error: "ENOENT" };
    if (o.ensureFails) return { code: o.ensureFails.code, stdout: "", stderr: o.ensureFails.stderr };
    const d = current();
    return d ? { code: 0, stdout: d.ensureJson(), stderr: "" } : { code: null, stdout: "", stderr: "", error: "ENOENT" };
  };
  const h = await dataHost({
    features: o.features ?? [o.pollMs ? makeMdpFeature({ pollMs: o.pollMs }) : mdpFeature],
    ...(o.spawn ? { spawn: o.spawn } : {}),
    runner,
    scripts: { "machine.exec": execScript(o.remote ? { "on:devbox mdp daemon --ensure": o.remote.ensureJson() } : {}) },
    machine: {
      version: "9.9.9", spaces: [], installed: [],
      terminals: o.terminals ?? [claude("t1", "sess-1"), claude("devbox/t1", "sess-r")],
      remotes: [{ name: "devbox", state: "connected", host: "me@devbox:2222" }],
    } as never,
  });
  return Object.assign(h, {
    call: (path: string, init: RequestInit = {}) => fetch(h.base + path, { ...init, headers: { Authorization: `Bearer ${h.token}`, ...(init.headers ?? {}) } }),
  });
}
