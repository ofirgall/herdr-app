import { parseModes } from "./resume.js";
export { parseModes };
/** The session id of a transcript path (`…/<id>.jsonl`), else null. */
export declare function sessionId(transcript: any): string;
/** The Claude config dir a transcript lives under (`<dir>/projects/<project>/<id>.jsonl`), else null. */
export declare function configDir(transcript: any): string;
/**
 * `env` arguments that point Claude at the transcript's account: the default dir (`~/.claude`)
 * unsets CLAUDE_CONFIG_DIR (Claude keys its keychain entry on it), any other dir sets it.
 */
export declare function accountEnv(transcript: any, home: any): string[];
/** Claude's project folder name for a working folder: every character but a letter or digit is `-`. */
export declare const projectName: (dir: any) => string;
/**
 * The folder a session must be resumed from. Claude finds a session only in the project of the folder it
 * starts in, which is the folder the chat started in (or the worktree Claude moved it into). A chat's
 * `claude.cwd` follows its `cd`s, so this walks up from each candidate (the chat's folders, best first)
 * to the one whose project is the transcript's; with none, the first candidate.
 */
export declare function sessionFolder(transcript: any, candidates: any): any;
/**
 * A process's environment as `[name, value]` pairs, from either
 *  - Linux `/proc/<pid>/environ` with its NULs turned into newlines (`linux: true`), or
 *  - macOS `ps -wwE -o command= -p <pid>`: the process's argv joined by spaces, then its
 *    variables, space-separated. `argv` (hc's foreground argv) strips the command; a value
 *    holding " NAME=" would split there, which no variable we pass on does.
 */
export declare function parseProcEnv(text: any, { argv, linux }?: {
    argv?: any[];
    linux?: boolean;
}): string[][];
/** `NAME=value` arguments for `env` of the parent's variables a fork takes (NOT_INHERITED left out). */
export declare function inheritedEnv(pairs: any): any;
/** Whether session `id` runs as a KoalaVim sidekick (claude-sessions.tsv; resume's default too). */
export declare const isSidekick: (id: any, modes: any) => boolean;
/**
 * The argv of a fork of the session at `transcript`, as session `child`, with `message` as its
 * first prompt (optional) and the parent's variables `inherit` (inheritedEnv). Null without a
 * session.
 */
/** @param {string | null | undefined} transcript @param {{ child?: string, message?: string | null, modes?: Map<string, string>, home?: string, inherit?: string[] }} [opts] */
export declare function forkArgv(transcript: string | null | undefined, { child, message, modes, home, inherit }?: {
    child?: string;
    message?: string | null;
    modes?: Map<string, string>;
    home?: string;
    inherit?: string[];
}): any[];
/** The argv that resumes the session at `transcript` the way it ran. Null without a session. */
export declare function resumeArgv(transcript: any, { modes, home }?: {
    home?: string;
    modes?: Map<any, any>;
}): any[];
/** The terminal that runs session `id` (its `claude.transcript` label), else null. */
export declare function runningTerminal(id: any, terminals: any): any;
/** A fork's tab name: the parent's tab name with a fork mark (a numbered tab has none to keep). */
export declare function forkName(tabName: any): string;
/**
 * A fork request (herdr-fork's `{message, session, transcript}` JSON) → { message, session,
 * transcript } or null. `transcript` is the calling chat's own (from CLAUDE_CODE_SESSION_ID), which
 * beats the terminal's label: a `claude` run from the chat's shell relabels the terminal.
 */
export declare function parseRequest(text: any): {
    message: any;
    session: any;
    transcript: any;
};
/** A key or menu command: `tab[:<terminal>]`, `split[:<terminal>]` or `open:<transcript>`. */
export declare function parseCommand(name: any): {
    verb: any;
    terminal: any;
    transcript?: undefined;
} | {
    terminal?: undefined;
    verb: any;
    transcript: any;
};
