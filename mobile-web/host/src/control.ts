/**
 * The control socket: a unix socket at <state>/control.sock (mode 600) between the
 * CLI and the running host. Protocol: one request per connection, JSON lines.
 *
 *   client -> server  {"id":1,"cmd":"status","args":{...}}
 *   server -> client  {"id":1,"type":"event","name":"waiting","data":{...}}      (any number)
 *   server -> client  {"id":1,"type":"ask","qid":1,"prompt":"Allow? [y/N] "}    (any number, one at a time)
 *   client -> server  {"id":1,"type":"answer","qid":1,"value":"y"}
 *   server -> client  {"id":1,"type":"result","data":...}   or   {"id":1,"type":"error","message":"..."}
 *
 * The result/error line ends the exchange and the server closes the connection.
 * If the client disconnects first, the handler's `signal` aborts and pending asks reject.
 */
import { createServer, connect, type Server, type Socket } from "node:net";
import { chmodSync, existsSync, unlinkSync } from "node:fs";

export const MAX_LINE = 1024 * 1024;

export interface ControlContext {
  args: unknown;
  /** Sends an event line to the client while the command runs. */
  emit(name: string, data?: unknown): void;
  /** Asks the CLI user one line of input. Rejects if the client goes away. */
  ask(prompt: string): Promise<string>;
  /** `ask` with " [y/N] " (or " [Y/n] ") appended; empty answer takes the default. */
  confirm(prompt: string, defaultYes?: boolean): Promise<boolean>;
  /** Aborts when the client disconnects before the command is done. */
  signal: AbortSignal;
}

export type ControlHandler = (ctx: ControlContext) => unknown | Promise<unknown>;

export class ControlError extends Error {
  constructor(message: string) { super(message); this.name = "ControlError"; }
}
/** No host answers on the socket (not running, or the socket is stale). */
export class ControlUnavailable extends Error {
  constructor(readonly socketPath: string) { super("herdr-mobile is not running"); this.name = "ControlUnavailable"; }
}

/** Longest unix socket path portable across macOS (104) and Linux (108). */
const MAX_PATH = 100;

function lines(socket: Socket, onLine: (line: string) => void, onOverflow: () => void): void {
  let buf = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (line.trim()) onLine(line);
    }
    if (buf.length > MAX_LINE) onOverflow();
  });
}

/** Whether something answers a connection on `path`. */
function alive(path: string, timeoutMs = 1000): Promise<boolean> {
  return new Promise((resolve) => {
    const s = connect(path);
    const done = (v: boolean) => { s.destroy(); resolve(v); };
    s.setTimeout(timeoutMs, () => done(true)); // something is there but slow: treat as alive
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
  });
}

export class Control {
  private server: Server | undefined;
  private handlers = new Map<string, ControlHandler>();
  private sockets = new Set<Socket>();

  constructor(readonly socketPath: string) {
    this.add("ping", () => "pong");
  }

  /** Registers (or replaces) a command. Modules call this before `listen` or after. */
  add(name: string, handler: ControlHandler): void { this.handlers.set(name, handler); }

  /**
   * Starts listening. A socket file left by a dead process is removed; if a live host
   * answers on it, this throws (one host per state folder).
   */
  async listen(): Promise<void> {
    if (this.socketPath.length > MAX_PATH) throw new Error(`control socket path is too long for a unix socket (${this.socketPath.length} > ${MAX_PATH}); set HERDR_MOBILE_HOME to a shorter folder`);
    if (existsSync(this.socketPath)) {
      if (await alive(this.socketPath)) throw new Error(`herdr-mobile is already running (${this.socketPath} answers)`);
      unlinkSync(this.socketPath);
    }
    const server = createServer((s) => this.serve(s));
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.socketPath, () => { server.off("error", reject); resolve(); });
    });
    chmodSync(this.socketPath, 0o600);
  }

  async close(): Promise<void> {
    const s = this.server;
    this.server = undefined;
    if (!s) return;
    await new Promise<void>((resolve) => { s.close(() => resolve()); for (const c of this.sockets) c.destroy(); });
    try { unlinkSync(this.socketPath); } catch { /* already gone */ }
  }

  private serve(socket: Socket): void {
    const abort = new AbortController();
    const answers = new Map<number, { resolve(v: string): void; reject(e: Error): void }>();
    let started = false;
    let id: unknown = null;
    let qid = 0;
    const send = (msg: Record<string, unknown>) => { if (!socket.destroyed) socket.write(JSON.stringify({ id, ...msg }) + "\n"); };
    this.sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => {
      this.sockets.delete(socket);
      abort.abort();
      for (const a of answers.values()) a.reject(new Error("client disconnected"));
      answers.clear();
    });
    lines(socket, (line) => {
      let msg: any;
      try { msg = JSON.parse(line); } catch { send({ type: "error", message: "bad request" }); return void socket.end(); }
      if (msg?.type === "answer") {
        const a = answers.get(msg.qid);
        if (a) { answers.delete(msg.qid); a.resolve(String(msg.value ?? "")); }
        return;
      }
      if (started) return;
      started = true;
      id = msg?.id ?? null;
      const handler = typeof msg?.cmd === "string" ? this.handlers.get(msg.cmd) : undefined;
      if (!handler) { send({ type: "error", message: `unknown command: ${String(msg?.cmd)}` }); return void socket.end(); }
      const ask = (prompt: string) => new Promise<string>((resolve, reject) => {
        if (abort.signal.aborted) return reject(new Error("client disconnected"));
        const q = ++qid;
        answers.set(q, { resolve, reject });
        send({ type: "ask", qid: q, prompt });
      });
      const ctx: ControlContext = {
        args: msg.args,
        emit: (name, data) => send({ type: "event", name, data }),
        ask,
        confirm: async (prompt, defaultYes = false) => {
          const a = (await ask(`${prompt} [${defaultYes ? "Y/n" : "y/N"}] `)).trim().toLowerCase();
          return a === "" ? defaultYes : a === "y" || a === "yes";
        },
        signal: abort.signal,
      };
      Promise.resolve()
        .then(() => handler(ctx))
        .then((data) => send({ type: "result", data: data ?? null }), (e) => send({ type: "error", message: (e as Error).message ?? String(e) }))
        .finally(() => socket.end());
    }, () => socket.destroy());
    socket.on("end", () => { /* client half-close: keep going until the handler is done */ });
  }
}

export interface ControlCallOptions {
  onEvent?: (name: string, data: unknown) => void;
  /** Answers a question from the host. Without it, a question fails the call. */
  onAsk?: (prompt: string) => Promise<string>;
  /** Fail if no final line arrives in this long. Default: none (interactive commands wait for people). */
  timeoutMs?: number;
}

/** Runs `cmd` on the host and resolves with its result. Rejects ControlUnavailable or ControlError. */
export function controlCall<T = unknown>(socketPath: string, cmd: string, args: unknown = {}, opts: ControlCallOptions = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const socket = connect(socketPath);
    let settled = false;
    const finish = (fn: () => void) => { if (settled) return; settled = true; clearTimeout(timer); socket.destroy(); fn(); };
    const timer = opts.timeoutMs ? setTimeout(() => finish(() => reject(new ControlError(`no answer to ${cmd} in ${opts.timeoutMs} ms`))), opts.timeoutMs) : undefined;
    socket.once("error", (e: NodeJS.ErrnoException) => {
      finish(() => reject(e.code === "ENOENT" || e.code === "ECONNREFUSED" || e.code === "ENOTSOCK" ? new ControlUnavailable(socketPath) : e));
    });
    socket.once("connect", () => socket.write(JSON.stringify({ id: 1, cmd, args }) + "\n"));
    socket.on("close", () => finish(() => reject(new ControlError("connection closed before the command finished"))));
    lines(socket, (line) => {
      let msg: any;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.type === "event") opts.onEvent?.(msg.name, msg.data);
      else if (msg.type === "ask") {
        const answer = opts.onAsk ? opts.onAsk(String(msg.prompt)) : Promise.reject(new ControlError("the host asked a question and no answer is possible here"));
        answer.then(
          (value) => { if (!settled) socket.write(JSON.stringify({ id: 1, type: "answer", qid: msg.qid, value }) + "\n"); },
          (e) => finish(() => reject(e)),
        );
      } else if (msg.type === "result") finish(() => resolve(msg.data as T));
      else if (msg.type === "error") finish(() => reject(new ControlError(String(msg.message))));
    }, () => finish(() => reject(new ControlError("reply too large"))));
  });
}

/** True when a host answers `ping` on the socket. */
export async function controlAlive(socketPath: string): Promise<boolean> {
  try { await controlCall(socketPath, "ping", {}, { timeoutMs: 2000 }); return true; } catch { return false; }
}
