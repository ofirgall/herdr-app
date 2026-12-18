import { parseError } from "./ez.js";
export { parseError };
/** Rows a search asks fr for; the list is a ranked top, not every session. */
export declare const LIMIT = 150;
/** fr's dark-theme color for the agents it knows; others take the theme's accent. */
export declare const AGENT_COLOR: {
    antigravity: string;
    claude: string;
    codex: string;
    hermes: string;
    kimi: string;
};
/** The query fr sees: the typed text plus the chosen account (`account:` is fr's keyword). */
export declare function frQuery(text: any, account: any): string;
/**
 * fr arguments for a ranked page of sessions. The index is served as it is (--no-refresh),
 * so typing stays instant; `refreshArgs` updates it once per open.
 */
export declare function searchArgs(text: any, { account, agent, offset, limit, snippet }?: {
    account?: any;
    agent?: any;
    limit?: number;
    offset?: number;
    snippet?: boolean;
}): string[];
/** Scans for new and changed sessions, returning nothing worth reading. */
export declare const refreshArgs: () => string[];
/** Days a closed conversation stays in the Chats list at first; "Show more" widens it. */
export declare const RECENT_DAYS = 14;
/**
 * fr arguments for every session whose last turn is within `days` days (fr's `date:<Nd`), with
 * nothing filtered out (all agents, folders and accounts). Served from the index as it is
 * (--no-refresh, about 0.02 s): run `refreshArgs()` first, separately and at most about once a minute.
 * Parse with `parseSessions`. `days` is a whole number of at least 1 (RECENT_DAYS when unusable).
 * @param {number} [days]
 */
export declare function recentArgs(days?: number): string[];
/** Repos one scoped search covers; the rest are reported as `extra` (a chip shows "+N"). */
export declare const SCOPE_REPOS = 8;
/**
 * fr arguments for a search limited to a card (`card.scope`): one search per repo, the typed text plus
 * fr's `dir:<repo name>` (a substring match, so worktrees `.ez/<repo>/<branch>` and `<repo>/.claude/worktrees/<x>`
 * are found, and so are look-alikes such as `drift-tools` for `drift`: filter the results with `inScope`).
 * No date limit. At most `SCOPE_REPOS` repos are searched; `extra` holds the rest (`{ repos, names }`, or null),
 * searched when the caller asks again with them as the scope. Merge the answers by recency.
 * `opts` are `searchArgs`' (account, agent, offset, limit, snippet).
 * @param {{ repos: string[], names: string[] } | null | undefined} scope
 * @param {string} text
 * @param {Parameters<typeof searchArgs>[1]} [opts]
 * @returns {{ queries: string[][], extra: { repos: string[], names: string[] } | null }}
 */
export declare function scopeQueries(scope: {
    repos: string[];
    names: string[];
} | null | undefined, text: string, opts?: Parameters<typeof searchArgs>[1]): {
    queries: string[][];
    extra: {
        repos: string[];
        names: string[];
    } | null;
};
/**
 * Whether an fr session belongs to a scope: its folder's repo key (`repoGroup`, as the Chats list groups
 * it: `repoOf` is git's common dir for a folder that exists, else the worktree path rules) is one of
 * `scope.repos`. No scope: everything is in. Exact keys, so `drift-tools` is not `drift`.
 * @param {{ directory?: string } | null | undefined} session
 * @param {{ repos: string[] } | null | undefined} scope
 * @param {((folder: string) => string | null | undefined) | undefined} [repoOf]
 */
export declare function inScope(session: {
    directory?: string;
} | null | undefined, scope: {
    repos: string[];
} | null | undefined, repoOf?: ((folder: string) => string | null | undefined) | undefined): boolean;
/** The sessions of fr's JSON output. Unreadable output: `[]` with `parseError(result)` set. */
export declare function parseSessions(stdout: any): any;
/** fr's count of every match (its meta.total), or null. A number can't carry a reason: for why
 *  it is null, see `parseTotalError`. */
export declare function parseTotal(stdout: any): any;
/** The reason `parseTotal(stdout)` is null, or null when it reads. */
export declare function parseTotalError(stdout: any): string;
/** Every session, light enough to read once per open for the filter chips. */
export declare const allArgs: () => string[];
/** A session's account as fr shows it: its `account_label` (the default store's is the email
 *  it's logged in as), else worked out from the account. "" without an account. */
export declare const sessionAccount: (s: any) => any;
/** The account labels and agents among sessions, in first-seen order, for the filter chips.
 *  A chip filters by label (`account:<label>`), so one label covers every store it names. */
export declare function facets(sessions: any): {
    accounts: any[];
    agents: any[];
};
/** An account's short name, as fr labels it: "default", the local part of a personal mail
 *  address (me@gmail.com is "me"), else the whole address (me@corp.io). */
export declare function accountLabel(account: any): string;
/** The app's icon for an agent (a path in the app's home folder, as programs.json has it);
 *  `tint`: a one-color glyph drawn with svg() in the agent's color, else image(). */
export declare const AGENT_ICON: {
    antigravity: {
        icon: string;
        tint: boolean;
    };
    claude: {
        icon: string;
        tint: boolean;
    };
    codex: {
        icon: string;
        tint: boolean;
    };
    "copilot-cli": {
        icon: string;
        tint: boolean;
    };
    "copilot-vscode": {
        icon: string;
        tint: boolean;
    };
    crush: {
        icon: string;
        tint: boolean;
    };
    cursor: {
        icon: string;
        tint: boolean;
    };
    grok: {
        icon: string;
        tint: boolean;
    };
    hermes: {
        icon: string;
        tint: boolean;
    };
    kimi: {
        icon: string;
        tint: boolean;
    };
    opencode: {
        icon: string;
        tint: boolean;
    };
    pi: {
        icon: string;
        tint: boolean;
    };
};
/**
 * Short names for directories, as fr's list shows them: each its last folder, with folders
 * before it added one at a time while another directory would end the same way (~/a/api and
 * ~/b/api are a/api and b/api). Under home, ~ counts as the first folder; a name that needs
 * the whole path keeps its leading /. A Map from directory to name.
 */
export declare function shortDirectories(directories: any, home?: string): Map<any, any>;
/** Steps through [null, ...list] (null: all) by `by`, wrapping. */
export declare function cycle(list: any, current: any, by?: number): any;
/** "now", "5m", "3h", "2d", "6w", "4mo", "1y" from an ISO time. */
export declare function ago(timestamp: any, now?: number): string;
export declare const tilde: (p: any, home: any) => any;
/**
 * fr's snippet as turns: a user turn starts with "» ", an agent turn with two spaces. fr marks
 * only a message's first paragraph, so an unmarked paragraph continues the turn before it;
 * "..." (where fr cut the text) and text before any turn are "other".
 */
export declare function turns(snippet: any): any[];
/** Search words of a query (what the preview highlights), lowercased, without keywords. */
export declare function terms(text: any): string[];
/** [start, end) of every case-insensitive match of `words` in text, in order, not overlapping. */
export declare function hits(text: any, words: any): any[];
/** The key for a session in caches and routes: two machines can hold the same id after a copy. */
export declare const sessionKey: (machine: any, id: any) => string;
/**
 * Combines each machine's answer into one list. Every session gets `machine`. With query text the
 * lists keep fr's rank and interleave by rank position (each machine's first, then second, ...),
 * ties by newer time; without, newest first. `total` adds up; a machine that has not answered is
 * absent, so merge again when it does.
 * @param {{ machine: string, sessions?: any[], total?: number | null }[]} results
 * @param {{ query?: string }} [opts]
 */
export declare function mergeMachines(results: {
    machine: string;
    sessions?: any[];
    total?: number | null;
}[], { query }?: {
    query?: string;
}): {
    sessions: any[];
    total: number;
};
