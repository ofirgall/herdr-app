import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

export interface BinDeps {
  env?: NodeJS.ProcessEnv;
  home?: string;
  /** Whether `path` is an executable file. Tests inject one. */
  isExecutable?: (path: string) => boolean;
}

const executable = (p: string): boolean => {
  try { accessSync(p, constants.X_OK); return true; } catch { return false; }
};

/** The first `name` found on PATH, or null. */
export function findOnPath(name: string, deps: BinDeps = {}): string | null {
  const ok = deps.isExecutable ?? executable;
  for (const dir of (deps.env ?? process.env).PATH?.split(delimiter) ?? []) {
    if (dir && ok(join(dir, name))) return join(dir, name);
  }
  return null;
}

export const MAC_TAILSCALE = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";

/** `tailscale` on PATH, else the macOS app's binary; null when neither exists. */
export function tailscalePath(deps: BinDeps = {}): string | null {
  const ok = deps.isExecutable ?? executable;
  return findOnPath("tailscale", deps) ?? (ok(MAC_TAILSCALE) ? MAC_TAILSCALE : null);
}

/** `hc` on PATH, else ~/.local/bin/hc; null when neither exists. */
export function hcPath(deps: BinDeps = {}): string | null {
  const ok = deps.isExecutable ?? executable;
  const fallback = join(deps.home ?? homedir(), ".local", "bin", "hc");
  return findOnPath("hc", deps) ?? (ok(fallback) ? fallback : null);
}
