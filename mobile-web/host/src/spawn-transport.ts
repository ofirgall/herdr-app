import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import type { Transport } from "../../app/src/transport";

export type SpawnFn = (cmd: string, args: string[]) => ChildProcess;
/** Makes one new connection to the local core. Injectable: tests return a FakeCore's `connect()`. */
export type TransportFactory = () => Transport;

export const defaultSpawn: SpawnFn = (c, a) => nodeSpawn(c, a, { stdio: ["pipe", "pipe", "pipe"] });

/** A child process as a Transport: stdout -> onData, stderr -> onStderr, exit -> onClose. */
export function spawnTransport(cmd: string, args: string[], spawn: SpawnFn = defaultSpawn): Transport {
  const data: ((b: Uint8Array) => void)[] = [];
  const err: ((b: Uint8Array) => void)[] = [];
  const closed: ((r: string) => void)[] = [];
  let ended = false;
  const finish = (reason: string) => {
    if (ended) return;
    ended = true;
    for (const cb of closed) cb(reason);
  };
  const child = spawn(cmd, args);
  child.stdout?.on("data", (b: Buffer) => { for (const cb of data) cb(Uint8Array.from(b)); });
  child.stderr?.on("data", (b: Buffer) => { for (const cb of err) cb(Uint8Array.from(b)); });
  child.stdin?.on("error", () => {});
  child.on("error", (e: NodeJS.ErrnoException) => {
    // Core.connect classifies "not found" on stderr as a missing hc.
    for (const cb of err) cb(new TextEncoder().encode(`${cmd}: command not found (${e.code ?? e.message})`));
    finish(String(e.message));
  });
  child.on("close", (code, signal) => finish(`exited ${code ?? signal}`));
  return {
    write(bytes) { if (!ended) child.stdin?.write(bytes); },
    onData(cb) { data.push(cb); },
    onStderr(cb) { err.push(cb); },
    onClose(cb) { closed.push(cb); },
    close() { try { child.kill(); } catch { /* already gone */ } finish("closed"); },
  };
}
