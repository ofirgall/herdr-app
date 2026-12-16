import { spawn } from "node:child_process";

export interface RunResult {
  /** Exit code; null when the process could not start or was killed. */
  code: number | null;
  stdout: string;
  stderr: string;
  /** Set when it could not start (`ENOENT`) or timed out (`timeout`). */
  error?: string;
}

export interface RunOptions {
  /** Written to stdin, then stdin is closed. */
  input?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

/**
 * Every external command (tailscale, ssh, ssh-keygen, ...) goes through one of
 * these so tests inject fakes. It never rejects: failures come back in the result.
 */
export type CommandRunner = (cmd: string, args: string[], opts?: RunOptions) => Promise<RunResult>;

export const defaultRunner: CommandRunner = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let error: string | undefined;
    let settled = false;
    const done = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, ...(error ? { error } : {}) });
    };
    let child;
    try {
      child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], env: opts.env ?? process.env });
    } catch (e) {
      error = String((e as Error).message);
      return resolve({ code: null, stdout, stderr, error });
    }
    const timer = setTimeout(() => {
      error = "timeout";
      child.kill("SIGKILL");
    }, opts.timeoutMs ?? 15000);
    child.stdout.on("data", (b: Buffer) => { stdout += b.toString("utf8"); });
    child.stderr.on("data", (b: Buffer) => { stderr += b.toString("utf8"); });
    child.stdin.on("error", () => {});
    child.on("error", (e: NodeJS.ErrnoException) => { error = e.code ?? e.message; done(null); });
    child.on("close", (code) => done(code));
    child.stdin.end(opts.input ?? "");
  });
