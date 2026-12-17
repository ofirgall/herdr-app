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
