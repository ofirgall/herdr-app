import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";

/** The last `n` lines of a file's text. */
export function lastLines(text: string, n: number): string {
  const all = text.split("\n");
  if (all[all.length - 1] === "") all.pop();
  return all.slice(-n).join("\n") + (all.length ? "\n" : "");
}

function readFrom(path: string, from: number, to: number): string {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(to - from);
    readSync(fd, buf, 0, buf.length, from);
    return buf.toString("utf8");
  } finally { closeSync(fd); }
}

/** Prints the end of the log; with `follow`, keeps printing what is appended until `signal` aborts. */
export async function tailLog(path: string, opts: { lines: number; follow: boolean; out: (s: string) => void; signal?: AbortSignal; pollMs?: number }): Promise<void> {
  if (!existsSync(path)) {
    opts.out(`no log yet (${path})\n`);
    if (!opts.follow) return;
  }
  let pos = 0;
  if (existsSync(path)) {
    const size = statSync(path).size;
    // The last lines come from the last 256 KiB at most.
    const from = Math.max(0, size - 256 * 1024);
    opts.out(lastLines(readFrom(path, from, size), opts.lines));
    pos = size;
  }
  if (!opts.follow) return;
  while (!opts.signal?.aborted) {
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 300));
    if (!existsSync(path)) continue;
    const size = statSync(path).size;
    if (size < pos) pos = 0; // rotated or truncated
    if (size > pos) {
      opts.out(readFrom(path, pos, size));
      pos = size;
    }
  }
}
