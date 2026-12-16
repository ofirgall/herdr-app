import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Host } from "../../src/host.ts";
import { createPairing, type Pairing, type PairingOptions } from "../../src/pairing/pair.ts";
import type { CommandRunner } from "../../src/runner.ts";
import { State } from "../../src/state.ts";
import { controlCall } from "../../src/control.ts";
import { fakeCore, makeDist, tmpDir, tmpHome } from "../helpers.ts";

/** A fresh ssh-ed25519 public key line, as the phone would send it. */
export function newKey(comment = "herdr-mobile test"): string {
  const raw = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "der" }).subarray(-32);
  const str = (b: Buffer) => Buffer.concat([Buffer.from([0, 0, 0, b.length]), b]);
  const blob = Buffer.concat([str(Buffer.from("ssh-ed25519")), str(raw)]);
  return `ssh-ed25519 ${blob.toString("base64")}${comment ? " " + comment : ""}`;
}

export interface Call { cmd: string; args: string[]; input?: string }

export interface FakeSsh {
  runner: CommandRunner;
  /** Every external command run. */
  calls: Call[];
  /** `ssh-keygen -l -F` output by the name asked for. */
  known: Record<string, string>;
}

/** A stand-in for ssh-keygen. Pairing must never run `ssh`: any other command is recorded and fails. */
export function fakeSsh(): FakeSsh {
  const f: FakeSsh = { calls: [], known: {}, runner: undefined as never };
  f.runner = async (cmd, args, opts = {}) => {
    f.calls.push({ cmd, args, ...(opts.input !== undefined ? { input: opts.input } : {}) });
    if (cmd === "ssh-keygen") {
      const out = f.known[args[args.length - 1]!];
      return out ? { code: 0, stdout: out, stderr: "" } : { code: 1, stdout: "", stderr: "" };
    }
    return { code: null, stdout: "", stderr: "", error: "ENOENT" };
  };
  return f;
}

/** Calls that would reach another machine or write keys anywhere but the local file. */
export const sshCalls = (ssh: FakeSsh): Call[] => ssh.calls.filter((c) => c.cmd !== "ssh-keygen");

export const FP_ED = "SHA256:Wl0zkvEIYQxxKWfzPEVbPA0A2LbQjxZyxQCbnK3O6Es";
export const FP_RSA = "SHA256:abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";
export const keygenOut = (host: string, fps: [string, string][]): string =>
  `# Host ${host} found: line 3\n` + fps.map(([fp, alg]) => `256 ${fp} ${host} (${alg})`).join("\n") + "\n";

export interface Harness {
  host: Host;
  pairing: Pairing;
  ssh: FakeSsh;
  home: string;
  base: string;
  listing: { machines: unknown[] };
  /** Starts `pair` over the control socket and drives the phone side. */
  pair(opts?: { answers?: string[]; send?: (code: string, events: string[]) => Promise<void> }): PairRun;
  stop(): Promise<void>;
}

export interface PairRun {
  events: { name: string; data: any }[];
  prompts: string[];
  code: Promise<string>;
  result: Promise<any>;
}

const started: Host[] = [];
import { afterEach } from "vitest";
afterEach(async () => { for (const h of started.splice(0)) await h.shutdown(); });

export async function harness(opts: PairingOptions & { listing?: { machines: unknown[] }; setup?: (ssh: FakeSsh) => void } = {}): Promise<Harness> {
  const ssh = fakeSsh();
  opts.setup?.(ssh);
  const home = tmpDir("hh-");
  const listing = opts.listing ?? { machines: [] };
  let pairing!: Pairing;
  const host = new Host({
    state: new State({ dir: tmpHome() }), dist: makeDist(), port: 0, log: () => {}, env: { HOME: home, PATH: process.env.PATH },
    runner: ssh.runner, coreTransport: () => fakeCore().connect(),
    modules: [(h) => { pairing = createPairing(h, { listCore: async () => listing, hostname: "mac.local", username: "ofir", ...opts }); }],
  });
  await host.start();
  started.push(host);
  const base = `http://127.0.0.1:${host.http.port}`;
  const h: Harness = {
    host, pairing, ssh, home, base, listing,
    pair(o = {}) {
      const events: PairRun["events"] = [];
      const prompts: string[] = [];
      const answers = [...(o.answers ?? [])];
      let gotCode!: (c: string) => void;
      const code = new Promise<string>((r) => { gotCode = r; });
      const result = controlCall(host.control.socketPath, "pair", {}, {
        onEvent: (name, data: any) => {
          events.push({ name, data });
          if (name === "waiting") gotCode(data.code);
        },
        onAsk: async (p) => { prompts.push(p); return answers.shift() ?? ""; },
      });
      result.catch(() => {});
      return { events, prompts, code, result };
    },
    stop: () => host.shutdown(),
  };
  return h;
}

export const post = (base: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

export const readFile = (p: string): string => readFileSync(p, "utf8");
export { mkdirSync, join };
