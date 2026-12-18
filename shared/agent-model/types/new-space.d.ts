import { basename, trimSlash } from "./ez.js";
export { basename, trimSlash };
export declare const tilde: (p: any, home: any) => any;
export declare const inside: (p: any, dir: any) => any;
/** A typed folder as a path: `/…` as is, `~` and `~/…` under home; null for anything else. */
export declare function typedPath(text: any, home: any): any;
/**
 * The project cards, de-duplicated by path (design D5):
 *  1. the focused folder, tagged "here" (its registered repo's card when it is inside one);
 *  2. ez's repos in ez's order, "open" when a space is in one;
 *  3. folders of open spaces and recent spaces ez does not know ("open" for open ones);
 *  4. home, when ez listed nothing.
 * `spaces`: the folders of this machine's open spaces; `recent`: recently closed ones.
 * Each card: { path, name, branch, repo, is_git, default_branch, tags }.
 */
export declare function mergeProjects({ focusedCwd, spaces, recent, repos, home }?: {
    focusedCwd?: any;
    home?: string;
    recent?: any[];
    repos?: any[];
    spaces?: any[];
}): any[];
/** Projects under the workspace roots that ez has not registered, as cards tagged "not opened yet". */
export declare function workspaceCards(projects: any, home?: string): any;
/** A fuzzy score of `needle` in `hay` (higher is better), or null when not every letter is there in order. */
export declare function fuzzy(hay: any, needle: any): any;
/** Cards matching the search text, best first: every word must match the name or the path; a
 *  name match beats a path match, then the cards' own order. No text: the cards as they are. */
export declare function rank(cards: any, text: any, home?: string): any;
/** A tile's label for a shell line: `ai` → "AI", `claude --x` → "Claude". */
export declare function lineName(line: any): string;
/** The installed agent programs.json declares for an `on_new_space` line: its key is the line, or
 *  its `run` joined is the line. It lets the default tile take a first message. */
export declare function lineAgent(line: any, agents: any): any;
/**
 * What can run, in order (design D4). Each tile: { key, name, tag, argv, takesTask, taskArgv, icon, tint, tip }.
 *  - this computer with `on_new_space`: the default tile sends no argv (the app runs the line); it
 *    takes a first message when programs.json declares the line as an agent (then started as its run);
 *  - otherwise the first installed agent is the default;
 *  - Terminal: a plain shell; asked for as `[shell]` only when a bare space would run on_new_space;
 *  - every other installed agent.
 * With nothing installed and no on_new_space, Terminal is the default.
 */
export declare function tiles(onNewSpace: any, agents: any, machine?: any, shell?: string): any[];
/** The tiles a chat can start: agents only (those that take a first message), no plain terminal. */
export declare const agentTiles: (list: any) => any;
/** The tile to keep after the tiles change: the same key when it is still there, else the first. */
export declare const keepTile: (list: any, key: any) => any;
/** Why a branch name is refused (git check-ref-format's rules), or null when it is fine. */
export declare function branchError(name: any): string;
export declare const validBranch: (name: any) => boolean;
/** A branch name to accept as it is: wip-<MMDD>, made unique among `taken`. */
export declare function suggestBranch(date?: Date, taken?: any[]): string;
/** The space showing a folder: the space whose place (first terminal's folder) is inside it, the
 *  deepest of `others` (other checkouts) excluded. `places`: [{ id, path }] on the same machine. */
export declare function spaceAt(path: any, places: any, others?: any[]): any;
/**
 * What Create does (design D6). `choice`:
 *   { tile, folder, machine, name, tab, task, background,
 *     branch: null | name, repo: { main, registered, id } | null (for a branch),
 *     existing: { checkout, space } | null (the branch's checkout and the space showing it) ,
 *     repoId: the folder's registered repo (touched after a plain space) }
 * `context`: { connected, ez (ez answered on that machine), onCreate, chat, spaces }. `onCreate: "none"` is for
 * callers that place the space themselves (the phone): the `ez` step gets `--on-create none`, runs
 * in the foreground and has no `EZ_HERDR_BACKEND` env. Any other value is ez's own `--on-create`
 * plugin; left out, the app's way (the background `herdr` job for a bare space).
 * Returns one of
 *   { error }                                  stays open with the sentence
 *   { kind: "space", args, touch }             space.new, then `ez repo touch <touch>` unawaited
 *   { kind: "tab", space, args }              chat mode (`context.chat`) only: `tab.new` in that open space with `args`
 *                                              `{ machine, argv, task?, tab?, focus? }` (the agent, its first message); for the
 *                                              open space of `context.spaces` ({ id, folder, machine? }) whose folder is the chosen
 *                                              one, with the branch switch off. No such space, or a branch: the plans below
 *   { kind: "select", id }                     space.select
 *   { kind: "ez", args, cwd, env, background, space, toast }  ez session new; `space`: space.new args
 *                                              without folder, for after a foreground run
 *   { kind: "add", args, cwd, next, fallback } ez add first, then `next`, else `fallback`
 *   { kind: "worktree", props }                the ez-worktree dialog makes it
 * @param {any} choice
 * @param {{ connected?: boolean, ez?: boolean, onCreate?: string, chat?: boolean, spaces?: { id: string, folder?: string | null, machine?: string | null }[] }} [context]
 */
export declare function plan(choice: any, { connected, ez, onCreate, chat, spaces }?: {
    connected?: boolean;
    ez?: boolean;
    onCreate?: string;
    chat?: boolean;
    spaces?: {
        id: string;
        folder?: string | null;
        machine?: string | null;
    }[];
}): {
    error: string;
    space?: undefined;
    touch?: undefined;
    id?: undefined;
    kind?: undefined;
    args?: undefined;
    cwd?: undefined;
    next?: undefined;
    fallback?: undefined;
} | {
    error?: undefined;
    kind: string;
    space: string;
    args: {
        machine: any;
        argv: any;
        task?: string;
        tab?: string;
        focus?: boolean;
    };
    touch?: undefined;
    id?: undefined;
    cwd?: undefined;
    next?: undefined;
    fallback?: undefined;
} | {
    error?: undefined;
    space?: undefined;
    kind: string;
    args: {
        machine: any;
        name?: string;
        tab?: string;
        argv?: any;
        task?: string;
        focus?: boolean;
        folder: any;
    };
    touch: any;
    id?: undefined;
    cwd?: undefined;
    next?: undefined;
    fallback?: undefined;
} | {
    error?: undefined;
    space?: undefined;
    touch?: undefined;
    kind: string;
    id: any;
    args?: undefined;
    cwd?: undefined;
    next?: undefined;
    fallback?: undefined;
} | {
    kind: string;
    props: {
        folder: any;
        machine: any;
        branch: string;
        tab?: string;
        argv?: any;
        task?: string;
    };
} | {
    kind: string;
    args: string[];
    cwd: any;
    env: any[];
    background: boolean;
    space: {
        machine: any;
        name?: string;
        tab?: string;
        argv?: any;
        task?: string;
        focus?: boolean;
    };
    toast: any;
} | {
    kind: string;
    args: string[];
    cwd: any;
    env: string[];
    background: boolean;
    space: any;
    toast: string;
} | {
    error?: undefined;
    space?: undefined;
    touch?: undefined;
    id?: undefined;
    kind: string;
    args: string[];
    cwd: any;
    next: {
        kind: string;
        args: string[];
        cwd: any;
        env: any[];
        background: boolean;
        space: {
            machine: any;
            name?: string;
            tab?: string;
            argv?: any;
            task?: string;
            focus?: boolean;
        };
        toast: any;
    } | {
        kind: string;
        args: string[];
        cwd: any;
        env: string[];
        background: boolean;
        space: any;
        toast: string;
    };
    fallback: {
        kind: string;
        props: {
            folder: any;
            machine: any;
            branch: string;
            tab?: string;
            argv?: any;
            task?: string;
        };
    };
};
/** Moves a card index by `by` in a two-column grid (±1: next/previous card, ±2: row), clamped. */
export declare const moveCard: (at: any, by: any, n: any) => number;
