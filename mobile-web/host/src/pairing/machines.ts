/**
 * The machine list a paired phone gets: this computer only (design D4). Every other
 * machine is reached through this computer's herdr-core, so the phone needs no entry,
 * key or fingerprint for it. Everything external goes through the injected runner.
 */
import { userInfo } from "node:os";
import { thisMachineName } from "../machine-name.ts";
import type { CommandRunner } from "../runner.ts";

export interface Machine {
  /** This computer's short host name. */
  name: string;
  id?: string;
  host: string;
  port: number;
  user: string;
  /** `SHA256:...` of every host key known_hosts holds for this host, all algorithms. Empty: the phone asks Trust on first connect. */
  fingerprints: string[];
  note?: string;
  source: "host";
}

/** Kept in the API for compatibility with older apps; always empty now. */
export interface Excluded { name: string; reason: string }

export interface MachineList {
  machines: Machine[];
  excluded: Excluded[];
}

/** The only place the relay may connect to for a host-paired phone. */
export const RELAY_ALLOW = ["127.0.0.1:22"];

export interface MachineDeps {
  runner: CommandRunner;
  env: NodeJS.ProcessEnv;
  hostname?: string;
  username?: string;
}

/**
 * Fingerprints from `ssh-keygen -l -F`. Both formats occur: `256 SHA256:abc host (ED25519)` (older)
 * and `host ED25519 SHA256:abc` (OpenSSH 9.x+). `# Host x found: line 3` lines are ignored.
 */
export function parseKeygenFingerprints(out: string): string[] {
  const found: string[] = [];
  for (const line of out.split("\n")) {
    if (line.trimStart().startsWith("#")) continue;
    const m = /(?:^|\s)(SHA256:[A-Za-z0-9+/]+)(?=\s|$)/.exec(line);
    if (m && !found.includes(m[1]!)) found.push(m[1]!);
  }
  return found;
}

/** Fingerprints in known_hosts for `host`. */
async function knownFingerprints(d: Pick<MachineDeps, "runner" | "env">, host: string): Promise<string[]> {
  const r = await d.runner("ssh-keygen", ["-l", "-F", host], { env: d.env, timeoutMs: 10000 });
  return parseKeygenFingerprints(r.stdout);
}

/** This computer as a phone connects to it: 127.0.0.1:22 through the relay. */
export async function thisComputer(d: MachineDeps): Promise<Machine> {
  // Both names the phone may meet when it connects to this computer.
  const lf = await Promise.all(["127.0.0.1", "localhost"].map((h) => knownFingerprints(d, h)));
  return {
    name: thisMachineName(d.hostname), host: "127.0.0.1", port: 22, user: d.username ?? userInfo().username,
    fingerprints: [...new Set(lf.flat())], source: "host",
  };
}

export async function resolveMachines(d: MachineDeps): Promise<MachineList> {
  return { machines: [await thisComputer(d)], excluded: [] };
}
