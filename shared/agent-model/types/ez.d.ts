export type Repo = {
    id: string;
    name: string;
    path: string;
    is_git: boolean;
    default_branch: string | null;
    branch: string | null;
    last_accessed: string | null;
    sessions: number | null;
};
export type WorkspaceProject = {
    path: string;
    name: string;
    is_git: boolean;
    repo_id: string | null;
};
export type Branch = {
    name: string;
    committed_at: string | null;
    is_default: boolean;
    current: boolean;
    remote_only: boolean;
    checkout: string | null;
    session: string | null;
};
export type Job = {
    id?: string;
    kind?: string;
    status?: string;
    session_name?: string;
    error?: string | null;
    log?: string | null;
    repo_path?: string | null;
    path?: string | null;
    stage?: string | null;
    [key: string]: any;
};
/** @typedef {{ id: string, name: string, path: string, is_git: boolean, default_branch: string | null, branch: string | null, last_accessed: string | null, sessions: number | null }} Repo */
/** @typedef {{ path: string, name: string, is_git: boolean, repo_id: string | null }} WorkspaceProject */
/** @typedef {{ name: string, committed_at: string | null, is_default: boolean, current: boolean, remote_only: boolean, checkout: string | null, session: string | null }} Branch */
/** @typedef {{ id?: string, kind?: string, status?: string, session_name?: string, error?: string | null, log?: string | null, repo_path?: string | null, path?: string | null, stage?: string | null, [key: string]: any }} Job */
export declare const trimSlash: (/** @type {string} */ p: string) => string;
export declare const basename: (/** @type {any} */ p: any) => string;
/** ez's own arguments (callers add `--no-color` and find the binary). */
export declare const repoArgs: (lru?: boolean) => string[];
export declare const workspaceArgs: () => string[];
export declare const branchArgs: (/** @type {string} */ repo: string) => string[];
export declare const addArgs: (/** @type {string} */ path: string) => string[];
export declare const touchArgs: (/** @type {string} */ repo: string) => string[];
export declare const jobListArgs: () => string[];
/**
 * `ez session new` arguments. `onCreate`: which on-create plugin ez runs; `"herdr"` (the default
 * when `background`) opens the space in the app when the worktree is ready, `"none"` writes
 * `--on-create none` (also overriding an `on_create` in ez's config) for callers that place the
 * space themselves. Without `background` and `onCreate`, no flag is written.
 * @param {string} branch @param {string} repo
 * @param {{ background?: boolean, onCreate?: string | null }} [opts]
 */
export declare function sessionNewArgs(branch: string, repo: string, { background, onCreate }?: {
    background?: boolean;
    onCreate?: string | null;
}): string[];
/** The reason a parser's result is empty, or null when the output was read. */
export declare const parseError: (/** @type {any} */ result: any) => any;
/** `ez repo list --json`: [{ id, name, path, is_git, default_branch, branch, last_accessed, sessions }].
 *  Fields a newer ez adds are ignored, ones an older ez lacks are null. Unreadable output: `[]`
 *  with `parseError(result)` set.
 *  @returns {Repo[]} */
export declare function parseRepos(/** @type {any} */ stdout: any): Repo[];
/** `ez workspace list --json`: [{ path, name, is_git, repo_id }]. Unreadable: `[]` plus error.
 *  @returns {WorkspaceProject[]} */
export declare function parseWorkspace(/** @type {any} */ stdout: any): WorkspaceProject[];
/** `ez repo branches --json`: [{ name, committed_at, is_default, current, remote_only, checkout, session }].
 *  Unreadable: `[]` plus error.
 *  @returns {Branch[]} */
export declare function parseBranches(/** @type {any} */ stdout: any): Branch[];
/** `ez job list --json`: { dir, jobs }. Unreadable (or an ez without `job list`): `{ dir: null,
 *  jobs: [] }` plus error. Jobs keep their unknown fields; entries that are not objects are dropped.
 *  @returns {{ dir: string | null, jobs: Job[], error?: string }} */
export declare function parseJobs(/** @type {any} */ stdout: any): {
    dir: string | null;
    jobs: Job[];
    error?: string;
};
/** ez's last error line, without its "ez: " prefix and plugin chatter. */
export declare const ezError: (/** @type {any} */ text: any, /** @type {string} */ what: string) => string;
/** The worktree path `ez session new --json` reports, or null. */
export declare function madePath(/** @type {any} */ stdout: any): string;
/** Failed create jobs not reported yet. @param {Job[] | undefined} jobs @param {Set<string>} seen */
export declare function newFailures(jobs: Job[] | undefined, seen: Set<string>): Job[];
/** Finished create jobs not reported yet, with the checkout they made. @param {Job[] | undefined} jobs @param {Set<string>} seen */
export declare function newDone(jobs: Job[] | undefined, seen: Set<string>): Job[];
/** Creates still running. @param {Job[] | undefined} jobs
 *  @returns {{ id: any, name: any, repoPath: any, stage: string | null }[]} */
export declare function running(jobs: Job[] | undefined): {
    id: any;
    name: any;
    repoPath: any;
    stage: string | null;
}[];
