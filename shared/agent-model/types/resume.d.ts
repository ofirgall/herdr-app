/** Where a machine keeps its session launch modes, under its `<state>` folder. */
export declare const sessionsFile: (stateDir: any) => string;
/** Session id → "sidekick" | "bare" from claude-sessions.tsv (the SessionStart hook's); first wins. */
export declare function parseModes(tsv: any): Map<any, any>;
/** The terminal running a session: its public `session.id`, else (Claude) its claude.transcript label ending in `<id>.jsonl`. Only
 *  terminals of `machine` count (absent: this computer's, the ones with no `machine`). */
/** @param {string} id @param {any[]} [terminals] @param {{ machine?: string | null }} [opts] */
export declare function runningTerminal(id: string, terminals?: any[], { machine }?: {
    machine?: string | null;
}): any;
/**
 * The open space a session resumes into: the first of `spaces` ({ id, folder, machine? }) on the
 * session's machine whose folder is the session's directory. null for none.
 * @param {string | null | undefined} directory
 * @param {{ id: string, folder?: string | null, machine?: string | null }[]} spaces
 * @param {string | null} [machine]
 */
export declare function spaceFor(directory: string | null | undefined, spaces: {
    id: string;
    folder?: string | null;
    machine?: string | null;
}[], machine?: string | null): string;
/**
 * What Enter does with a session:
 *  - { focus: terminal } when a terminal already runs it;
 *  - else { folder, argv } for space.new, in the session's folder ($HOME when gone), launched
 *    the way it ran. fr's Claude commands are `claude …`, `env -u CLAUDE_CONFIG_DIR claude …`
 *    (the default store while the env points at a cswap profile) and `cswap run <account> -- …`,
 *    all ending in `--resume <id>`. One that ran as a KoalaVim sidekick (or wasn't recorded,
 *    as almost every Claude session here runs in kv) reopens under `kv --ai --`, kv as its
 *    parent; one recorded "bare" keeps fr's command. Other agents keep fr's command.
 * With `spaces` (the open spaces: { id, folder, machine? }) a launch plan also says where it opens:
 * `space` is the open space on that machine whose folder is the session's folder (the caller
 * runs `tab.new` in it), or null (it runs `space.new`). Without `spaces` there is no `space` key.
 * A folder that is gone never matches (it opens in home: see `worktreePlan` to recreate it).
 * @param {any} session
 * @param {{ terminals?: any[], modes?: Map<string, string>, folderExists?: (dir: string) => boolean, home?: string, machine?: string | null, spaces?: { id: string, folder?: string | null, machine?: string | null }[] }} [opts]
 */
export declare function plan(session: any, { terminals, modes, folderExists, home, machine, spaces }?: {
    terminals?: any[];
    modes?: Map<string, string>;
    folderExists?: (dir: string) => boolean;
    home?: string;
    machine?: string | null;
    spaces?: {
        id: string;
        folder?: string | null;
        machine?: string | null;
    }[];
}): any;
/** git's arguments to list every local and remote branch of the repo git runs in (`parseRefs` reads it). */
export declare const branchRefsArgs: () => string[];
/**
 * `branchRefsArgs()` output as { local: Set<branch>, remote: Map<branch, remotes[]> } (remotes
 * sorted, `origin` first; `<remote>/HEAD` left out). Unreadable text: empty.
 * @param {string} stdout
 * @returns {{ local: Set<string>, remote: Map<string, string[]> }}
 */
export declare function parseRefs(stdout: string): {
    local: Set<string>;
    remote: Map<string, string[]>;
};
/**
 * What to ask when resuming a conversation whose folder is gone and was a worktree of a repo.
 * `folder`: the gone folder; it must have ez's or Claude's worktree layout (see `goneWorktree`),
 * else null: it was no known worktree, so resume in the home folder and say the folder is gone.
 * `refs`: the output of `branchRefsArgs()` run in the repo (`worktrees.goneWorktree(folder).repo`,
 * or `repo` here when the caller knows the main checkout better). `defaultBranch`: the repo's
 * default (ez's `default_branch`), else `main` or `master` when present.
 *
 * Returns { root (the folder to create), repo (where git runs: nest the new space under the
 * space of this folder), name (the worktree's name, its likely branch), layout, choices } with
 * the choices that exist, in order (each { id, label, ref?, branch?, needsRef? }):
 *   local   "Local branch <name>"       when the branch exists
 *   remote  "<remote>/<name>"           when pushed
 *   new     "New branch from <default>" a fresh branch (<name>, else <name>-2, ...) off the default branch
 *   ref     "Another ref…"              always: the person types a branch, tag or commit (`needsRef`)
 * Build the command for the chosen one with `worktreeArgs`.
 * @param {{ folder: string, refs?: string, defaultBranch?: string | null, repo?: string | null, ez?: boolean, registered?: boolean }} input
 */
export declare function worktreePlan({ folder, refs, defaultBranch, repo, ez, registered }: {
    folder: string;
    refs?: string;
    defaultBranch?: string | null;
    repo?: string | null;
    ez?: boolean;
    registered?: boolean;
}): {
    root: string;
    repo: string;
    name: string;
    layout: "claude" | "ez";
    ez: boolean;
    registered: boolean;
    choices: any[];
};
/**
 * The command that recreates the worktree for a chosen `worktreePlan` choice (its `id`; `ref` is
 * the typed ref of "ref"): { cmd, args, cwd, before? } to run on the session's machine, `before`
 * (`ez add`, when ez will make the worktree and does not know the repo yet) first. { error } for
 * an unknown choice or an unusable ref (empty, starting with "-", or with a space).
 *  - local:  `git worktree add <root> <branch>`
 *  - remote: `git worktree add --track -b <branch> <root> <remote>/<branch>` (detached when the local branch exists)
 *  - new:    `git worktree add -b <new> <root> <default>`; for ez's own layout, ez makes it:
 *            `ez session new <name> -r <repo> --on-create none --json`
 *  - ref:    `git worktree add <root> <ref>`
 * @param {NonNullable<ReturnType<typeof worktreePlan>>} plan
 * @param {string} id @param {string} [typed]
 * @returns {{ cmd: string, args: string[], cwd: string, before?: { cmd: string, args: string[], cwd: string } } | { error: string }}
 */
export declare function worktreeArgs(plan: NonNullable<ReturnType<typeof worktreePlan>>, id: string, typed?: string): {
    cmd: string;
    args: string[];
    cwd: string;
    before?: {
        cmd: string;
        args: string[];
        cwd: string;
    };
} | {
    error: string;
};
