export type Worktree = {
    path: string;
    branch: string | null;
    main: boolean;
    locked: boolean;
};
export type Tab = {
    id?: string;
};
export type SpaceLike = {
    machine?: string | null;
    tabs?: Tab[];
    folder?: string | null;
    [key: string]: any;
};
export type PaneLike = {
    tab?: string;
    cwd?: string | null;
    [key: string]: any;
};
/** @typedef {{ path: string, branch: string | null, main: boolean, locked: boolean }} Worktree */
/** @typedef {{ id?: string }} Tab */
/** @typedef {{ machine?: string | null, tabs?: Tab[], folder?: string | null, [key: string]: any }} SpaceLike */
/** @typedef {{ tab?: string, cwd?: string | null, [key: string]: any }} PaneLike */
/** git's arguments for every checkout of the repo whose folder git runs in. */
export declare const worktreeListArgs: () => string[];
/** git's arguments for each local branch's last commit time. */
export declare const lastCommitArgs: () => string[];
/**
 * The checkouts, in git's order (the main checkout first): `branch` is null for a detached head,
 * `locked` for a `git worktree lock`. Bare and prunable entries are left out. Unreadable text: [].
 * @param {string} stdout
 * @returns {Worktree[]}
 */
export declare function parseWorktrees(stdout: string): Worktree[];
/** `lastCommitArgs()` output as branch → unix seconds (0 when unreadable). @param {string} stdout @returns {Map<string, number>} */
export declare function parseLastCommit(stdout: string): Map<string, number>;
/** The checkouts with `at` (the branch's last commit, 0 when none), the main one first, then the most
 *  recently committed. @param {string} listOut @param {string} commitOut */
export declare function checkouts(listOut: string, commitOut: string): {
    path: string;
    branch: string | null;
    main: boolean;
    locked: boolean;
    at: number;
}[];
/** Where a space is now: its first terminal's live folder, else where it was made.
 *  @param {SpaceLike | null | undefined} space @param {PaneLike[]} panes @returns {string | null} */
export declare function place(space: SpaceLike | null | undefined, panes: PaneLike[]): string | null;
/**
 * The space showing a checkout: the one on machine `on` (null: this computer) whose place is in it,
 * the deepest checkout winning. `checkouts`: [{ path }] of the same repo.
 * @template {SpaceLike} S
 * @param {string} path @param {{ path: string }[]} checkouts @param {string | null | undefined} on
 * @param {S[]} spaces @param {PaneLike[]} panes @returns {S | null}
 */
export declare function spaceOf<S extends SpaceLike>(path: string, checkouts: {
    path: string;
}[], on: string | null | undefined, spaces: S[], panes: PaneLike[]): S | null;
/**
 * A worktree folder by its path alone, for folders that no longer exist (so git cannot say):
 *  - `<p>/.ez/<repo>/<name>[/...]` → repo `<p>/<repo>`, worktree `<p>/.ez/<repo>/<name>` (ez's layout);
 *  - `<repo>/.claude/worktrees/<name>[/...]` → repo `<repo>`, worktree `<repo>/.claude/worktrees/<name>`.
 * `name` is the worktree's folder name, normally its branch. null for any other folder.
 * @param {string | null | undefined} folder
 * @returns {{ repo: string, name: string, root: string, layout: "ez" | "claude" } | null}
 */
export declare function goneWorktree(folder: string | null | undefined): {
    repo: string;
    name: string;
    root: string;
    layout: "ez" | "claude";
} | null;
/**
 * The repo a folder belongs to, for the automatic groups. `repoOf(folder)` (git: the common dir of a
 * folder that exists) decides when it answers; otherwise, for folders git cannot answer for, the path
 * rule: `<p>/.ez/<repo>/<branch>` is `<p>/<repo>`, `<repo>/.claude/worktrees/<x>` is `<repo>`, and any
 * other folder is its own repo (a folder that is not in a git repo is its own group). No folder: "".
 * @param {string | null | undefined} folder
 * @param {((folder: string) => string | null | undefined) | undefined} [repoOf]
 * @returns {{ key: string, name: string }}
 */
export declare function repoGroup(folder: string | null | undefined, repoOf?: ((folder: string) => string | null | undefined) | undefined): {
    key: string;
    name: string;
};
