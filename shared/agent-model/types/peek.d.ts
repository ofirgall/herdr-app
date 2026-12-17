/** Bytes read from the end of a transcript: enough for the last few turns. */
export declare const PEEK_BYTES = 524288;
/**
 * `[cmd, args]` printing the last `bytes` of a transcript. Claude Code moves a session's transcript
 * into another project folder when it enters a worktree (a `relocated` entry), while the terminal's
 * label keeps the old path: then the newest same-named file in a sibling project folder is read.
 */
export declare function tailCommand(path: any, bytes?: number): (string | any[])[];
/**
 * The newest same-named file among `siblings` (`[{ path, mtimeMs }]` in sibling project folders),
 * or null: `tailCommand`'s fallback as a pure function, for callers that read files themselves.
 * Only files in another project folder of the same projects root count.
 */
export declare function relocatedTranscript(path: any, siblings: any): any;
/**
 * The facts in `stdout`, the tail of a transcript (its first line may be cut: it is skipped
 * unless the tail is the whole file). Every field is null when absent.
 */
export declare function parsePeek(stdout: any, whole?: boolean): {
    title: any;
    aiTitle: any;
    prompt: any;
    reply: any;
    replyAt: any;
    recap: any;
    recapAt: any;
    model: any;
    context: any;
    cwd: any;
    branch: any;
    lastPrompt: any;
};
/** "203k" for a token count. */
export declare function tokens(n: any): string;
/** "opus 5.5" for "claude-opus-5-5[1m]"; other names as given. */
export declare function modelName(id: any): string;
/** `path` with the home folder as `~`. */
export declare function tilde(path: any, home: any): string;
/** Markdown reduced to what a few lines of plain text can show: no fences, marks or link targets. */
export declare function plain(s: any): string;
