import * as nodeFs from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";

/** The file operations State uses; tests override some (e.g. `renameSync` that throws) to simulate crashes. */
export type StateFs = Pick<
  typeof nodeFs,
  "mkdirSync" | "chmodSync" | "openSync" | "writeSync" | "fsyncSync" | "closeSync" | "renameSync" | "readFileSync" | "unlinkSync" | "existsSync"
>;

/** The files each module owns. Not enforced: `State.file` takes any `*.json` name. */
export const STATE_FILES = ["devices.json", "subscriptions.json", "vapid.json", "notifier.json", "serve.json", "settings.json"] as const;

/** A state file that is unreadable. The host never replaces such a file silently. */
export class StateError extends Error {
  constructor(readonly path: string, message: string) {
    super(message);
    this.name = "StateError";
  }
}

export interface StateFileOptions<T> {
  /** The value while the file doesn't exist. Called each time, so it may return a fresh object. */
  default: () => T;
  /** Turns parsed JSON into T, or throws to report a wrong shape (becomes a StateError). */
  validate?: (raw: unknown) => T;
}

/** Where the state lives: `HERDR_MOBILE_HOME`, else ~/.config/herdr-mobile. */
export function stateHome(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  return env.HERDR_MOBILE_HOME || join(home, ".config", "herdr-mobile");
}

/** One typed JSON file. Reads are fresh from disk each time; writes are atomic. */
export class StateFile<T> {
  constructor(private state: State, readonly name: string, private opts: StateFileOptions<T>) {}

  get path(): string { return join(this.state.dir, this.name); }

  /** The saved value (the default when there is no file). Throws StateError when the file is corrupt. */
  load(): T {
    const fs = this.state.fs;
    let text: string;
    try {
      text = fs.readFileSync(this.path, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return this.opts.default();
      throw new StateError(this.path, `cannot read ${this.path}: ${(e as Error).message}`);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (e) {
      throw new StateError(this.path, `${this.path} is not valid JSON (${(e as Error).message}). Fix or delete it; the host will not overwrite it by itself.`);
    }
    if (!this.opts.validate) return raw as T;
    try {
      return this.opts.validate(raw);
    } catch (e) {
      throw new StateError(this.path, `${this.path} has an unexpected shape (${(e as Error).message}). Fix or delete it; the host will not overwrite it by itself.`);
    }
  }

  /** Writes `value`: temp file (mode 600) in the same folder, fsync, rename over the old file. */
  save(value: T): void {
    this.state.ensure();
    const fs = this.state.fs;
    const tmp = join(this.state.dir, `.${this.name}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
    let fd: number | undefined;
    try {
      fd = fs.openSync(tmp, "w", 0o600);
      fs.writeSync(fd, JSON.stringify(value, null, 2) + "\n");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(tmp, this.path);
    } catch (e) {
      if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } }
      try { fs.unlinkSync(tmp); } catch { /* a real crash leaves it; load never reads temp files */ }
      throw e;
    }
    // Make the rename itself durable (best effort; not supported everywhere).
    try {
      const d = nodeFs.openSync(dirname(this.path), "r");
      try { nodeFs.fsyncSync(d); } finally { nodeFs.closeSync(d); }
    } catch { /* ignore */ }
  }

  /** load, change, save. Synchronous, so it can't interleave with another update in this process. */
  update(fn: (current: T) => T): T {
    const next = fn(this.load());
    this.save(next);
    return next;
  }
}

export class State {
  readonly fs: StateFs;
  readonly dir: string;

  constructor(opts: { dir?: string; env?: NodeJS.ProcessEnv; fs?: Partial<StateFs> } = {}) {
    this.dir = opts.dir ?? stateHome(opts.env);
    this.fs = { ...nodeFs, ...opts.fs } as StateFs;
  }

  /** Creates the folder (700) if needed and tightens it if it was looser. Idempotent. */
  ensure(): void {
    this.fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.fs.chmodSync(this.dir, 0o700);
  }

  /** Where a file of the state folder lives (for sockets, logs: things that aren't JSON state). */
  path(name: string): string { return join(this.dir, name); }

  /** A typed JSON file of the state folder. */
  file<T>(name: string, opts: StateFileOptions<T>): StateFile<T> {
    if (!/^[\w.-]+\.json$/.test(name)) throw new Error(`bad state file name: ${name}`);
    return new StateFile<T>(this, name, opts);
  }
}
