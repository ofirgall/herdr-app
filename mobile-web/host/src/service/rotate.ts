import { chmodSync, copyFileSync, statSync, truncateSync } from "node:fs";
import type { Host } from "../host.ts";

export const LOG_MAX_BYTES = 5 * 1024 * 1024;
const HOUR = 60 * 60 * 1000;

/**
 * Copy-truncate: `path` -> `path.1` (the old `.1` is replaced), then `path` is emptied in place.
 * It works while another process (launchd, `start`) holds the file open in append mode.
 * Returns whether it rotated.
 */
export function rotateLog(path: string, maxBytes: number = LOG_MAX_BYTES): boolean {
  let size: number;
  try { size = statSync(path).size; } catch { return false; }
  if (size <= maxBytes) return false;
  copyFileSync(path, `${path}.1`);
  chmodSync(`${path}.1`, 0o600);
  truncateSync(path, 0);
  return true;
}

/** Host module: rotate host.log when the host starts and every hour while it runs. */
export function logRotationModule(host: Host, opts: { maxBytes?: number; everyMs?: number } = {}): void {
  const path = host.state.path("host.log");
  const check = () => {
    try { if (rotateLog(path, opts.maxBytes)) host.log("rotated host.log to host.log.1"); } catch (e) { host.log(`log rotation failed: ${(e as Error).message}`); }
  };
  check();
  const timer = setInterval(check, opts.everyMs ?? HOUR);
  timer.unref();
  host.onStopping(() => clearInterval(timer));
}
