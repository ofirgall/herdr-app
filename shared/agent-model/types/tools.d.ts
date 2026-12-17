export type ExecResult = {
    stdout?: string;
    stderr?: string;
    code?: number;
};
export type Exec = (cmd: string, args: string[], opts?: any) => Promise<ExecResult>;
export type ToolState = "available" | "missing" | "too-old" | "broken";
export type ToolResult = {
    tool: string;
    state: ToolState;
    path: string | null;
    version: string | null;
    minimum: string;
    hint: string | null;
};
export type MachineEnv = {
    home: string;
    stateDir: string;
};
export type HomeSource = string | ((on: string) => string | undefined | null);
/** @typedef {{ stdout?: string, stderr?: string, code?: number }} ExecResult */
/** @typedef {(cmd: string, args: string[], opts?: any) => Promise<ExecResult>} Exec */
/** @typedef {"available" | "missing" | "too-old" | "broken"} ToolState */
/** @typedef {{ tool: string, state: ToolState, path: string | null, version: string | null, minimum: string, hint: string | null }} ToolResult */
/** @typedef {{ home: string, stateDir: string }} MachineEnv */
/** @typedef {string | ((on: string) => string | undefined | null)} HomeSource */
/**
 * The declared tools. Raising a minimum is a change to this table only.
 * @type {{ [tool: string]: { min: string, features: string[], install: string } }}
 */
export declare const TOOLS: {
    [tool: string]: {
        min: string;
        features: string[];
        install: string;
    };
};
/**
 * `X.Y.Z` from `<tool> X.Y.Z` (the tool name is optional, a leading `v` and a
 * `-suffix` are allowed), else null.
 * @param {string} stdout
 * @param {string} [tool]
 * @returns {string | null}
 */
export declare function parseVersion(stdout: string, tool?: string): string | null;
/** -1, 0 or 1 comparing `X.Y.Z` strings numerically; an unreadable one sorts lowest. @param {string} a @param {string} b */
export declare function compareVersions(a: string, b: string): -1 | 0 | 1;
/**
 * The fixed command (argv, program first) that prints a machine's `$HOME` and
 * `$XDG_STATE_HOME` on two lines. `exec` with `{ on }` runs argv without a shell,
 * so the `sh -c` is part of it.
 * @returns {string[]}
 */
export declare const machineEnvArgs: () => string[];
/**
 * A machine's home and `<state>` folder (`$XDG_STATE_HOME`, else `<home>/.local/state`)
 * from `machineEnvArgs()` output; null when no absolute home came back.
 * @param {string} stdout
 * @returns {MachineEnv | null}
 */
export declare function parseMachineEnv(stdout: string): MachineEnv | null;
/**
 * A machine's home: this computer's `home` string, or `home(on)`, else asked of that
 * machine through `exec`. A `home` string is never used for another machine.
 * @param {{ exec: Exec, home?: HomeSource, on?: string }} deps
 * @returns {Promise<MachineEnv | null>}
 */
export declare function machineEnv({ exec, home, on }: {
    exec: Exec;
    home?: HomeSource;
    on?: string;
}): Promise<MachineEnv | null>;
/**
 * Finds `tool` on a machine: `<tool> --version` from the PATH, then
 * `<that machine's home>/.cargo/bin/<tool>`.
 * @param {{ exec: Exec, home?: HomeSource, on?: string, env?: MachineEnv | null }} deps `env` is the machine's already-learned home (null: unknown)
 * @param {string} tool
 * @returns {Promise<ToolResult>}
 */
export declare function detect({ exec, home, on, env }: {
    exec: Exec;
    home?: HomeSource;
    on?: string;
    env?: MachineEnv | null;
}, tool: string): Promise<ToolResult>;
export declare const REPROBE_MS: number;
/**
 * Detection with a cache per machine and tool. A result that is not `available` is
 * probed again after 5 minutes; `invalidate` forces it (for a call that failed to start).
 * A machine's home is learned once and kept; `machine(on)` gives it (and its `<state>` folder).
 * @param {{ exec: Exec, home?: HomeSource, now?: () => number }} deps
 */
export declare function makeTools({ exec, home, now }: {
    exec: Exec;
    home?: HomeSource;
    now?: () => number;
}): {
    machine: (on?: string) => Promise<MachineEnv | null>;
    /** @param {string} tool @param {string} [on] @returns {Promise<ToolResult>} */
    get(tool: string, on?: string): Promise<ToolResult>;
    /** @param {string} tool @param {string} [on] */
    invalidate(tool: string, on?: string): void;
};
