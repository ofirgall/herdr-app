import { RECENT_DAYS } from "./fr.js";
import { repoGroup } from "./worktrees.js";
export { RECENT_DAYS, repoGroup };
/** Closed conversations each "Show more" step reveals (clients add it to `more`); none show before the first. */
export declare const PER_GROUP = 10;
/** Running conversations that get a ctrl+N number. */
export declare const MAX_NUMBER = 10;
export type Repo = {
    /**
     * the repo's main folder (the same for all of its worktrees), the card's identity
     */
    key: string;
    /**
     * the repo's name
     */
    name: string;
};
export type MachineInput = {
    /**
     * the machine's name (as the app and the document placement know it)
     */
    name: string;
    /**
     * default true. Offline: pass the last data received; its rows are greyed and get no numbers
     */
    online?: boolean;
    /**
     * that machine's terminals: `{ address, status?, title?, labels?, session?: { agent, id }, folder?, program? }`;
     *    an agent terminal is one with a `session`, or `program.agent`, or `agent` set
     */
    terminals?: any[];
    /**
     * that machine's fr sessions (`fr.parseSessions`): `{ id, agent, title, directory, timestamp, message_count, resume_command, account, ... }`
     */
    sessions?: any[];
    /**
     * `lineage.parseForks(tsv)` rows of that machine
     */
    lineage?: any[];
    /**
     * that machine's `herdr.conversations` value (null: nothing organised yet)
     */
    doc?: any;
    /**
     * the folder's git common dir or main checkout, for folders that exist (the clients run git and cache it);
     * null or missing: `repoGroup`'s path rule decides
     */
    repoOf?: (folder: string) => string | null | undefined;
};
export type ChatRow = {
    kind: "chat";
    /**
     * unique across machines (`<machine>\0<key>`); use it as the row's identity
     */
    id: string;
    /**
     * `<agent>:<session id>` (the document's key), or `terminal:<address>` for an agent with no session
     */
    key: string;
    machine: string;
    /**
     * "claude", "codex", ...
     */
    agent: string;
    /**
     * null for a terminal-keyed row
     */
    sessionId: string | null;
    /**
     * the shown name: the document's title, else fr's, else the terminal's
     */
    title: string;
    /**
     * the document's title for it (what Rename edits), or null
     */
    custom: string | null;
    /**
     * where it ran ("" when unknown)
     */
    folder: string;
    repo: Repo;
    /**
     * last turn (ms); a running chat fr does not know yet counts as `now`
     */
    at: number;
    messages: number;
    /**
     * a terminal runs it now
     */
    running: boolean;
    /**
     * the running terminal's address (the first, by address)
     */
    terminal: string | null;
    /**
     * every terminal running it
     */
    terminals: string[];
    /**
     * the running agent's most urgent status ("blocked" | "working" | "done" | "idle" | ...)
     */
    status: string | null;
    /**
     * pin time (ms)
     */
    pinned: number | null;
    /**
     * archive mark (ms); an archived running chat still lists in its group
     */
    archived: number | null;
    /**
     * key of the chat it hangs under, null for a top-level row
     */
    parent: string | null;
    /**
     * key of the chat it was forked from (lineage), shown even when a manual parent overrides it
     */
    forkOf: string | null;
    /**
     * 0 for top-level, 1 under a parent, ...
     */
    depth: number;
    /**
     * rows nested directly under it in the list (hidden closed ones included)
     */
    children: number;
    /**
     * false for a terminal-keyed row: no pin, group, nesting, archive, title
     */
    organisable: boolean;
    /**
     * its machine is unreachable: greyed, no open or resume
     */
    offline: boolean;
    /**
     * the ctrl+N number (1..10), running chats of online machines only
     */
    number: number | null;
    /**
     * the card the row is in
     */
    cardId: string;
    /**
     * fr's session (for `resume.plan`: `resume_command`, `directory`, ...), null when fr does not list it
     */
    session: any | null;
    /**
     * fr's account label ("" without one)
     */
    account: string;
};
export type MoreRow = {
    kind: "more";
    id: string;
    machine: string;
    cardId: string;
    /**
     * closed conversations not shown yet
     */
    hidden: number;
};
export type LessRow = {
    kind: "less";
    id: string;
    machine: string;
    cardId: string;
    /**
     * closed conversations shown now
     */
    shown: number;
};
export type CardScope = {
    repos: string[];
    names: string[];
};
export type Card = {
    /**
     * `<machine>\0<group id>`; `<machine>\0pinned` and `<machine>\0archived` for the two fixed cards
     */
    id: string;
    machine: string;
    /**
     * repo: an automatic group; group: one of the person's
     */
    kind: "pinned" | "repo" | "group" | "archived";
    /**
     * the group id: `repo:<repo folder>` or `g-…`; null for pinned and archived
     */
    group: string | null;
    title: string;
    /**
     * the repo's folder for a repo card (to tell two repos of one name apart), else null
     */
    sub: string | null;
    /**
     * top to bottom, children right after their parent (`depth`), then "Show more" and "Show less"
     */
    rows: (ChatRow | MoreRow | LessRow)[];
    /**
     * repo card: its repo; user group: the repos of all its chats (hidden ones too); pinned and archived: null
     */
    scope: CardScope | null;
    /**
     * minimized (or Archived) and not opened: draw the header only
     */
    folded: boolean;
    /**
     * the document's flag of the group
     */
    minimized: boolean;
    offline: boolean;
    /**
     * over every chat of the card, folded or paged out too
     */
    counts: {
        running: number;
        closed: number;
        total: number;
        status: {
            status: string;
            count: number;
        }[];
    };
};
export type BuildResult = {
    /**
     * per machine in input order: Pinned, groups, Archived (empty cards left out, except the person's groups)
     */
    cards: Card[];
    /**
     * ctrl+N number -> row
     */
    index: Map<number, ChatRow>;
    machines: {
        name: string;
        online: boolean;
    }[];
};
/**
 * The running chats of online machines in list order, as the cards draw them (beyond the ten that
 * get a ctrl+N number too): what next/previous chat keys step through. Skips offline machines.
 * @param {Card[]} cards  `build().cards`
 * @returns {ChatRow[]}
 */
export declare function runningOrder(cards: Card[]): ChatRow[];
export type StripChat = {
    /**
     * the row's id
     */
    id: string;
    /**
     * the row's chat key
     */
    key: string;
    /**
     * the row's ctrl+N number (1..10), null past ten
     */
    index: number | null;
    title: string;
    status: string | null;
    /**
     * the terminal to focus
     */
    terminal: string;
    /**
     * the chat runs in a worktree of its repo, not the main checkout
     */
    worktree: boolean;
};
/**
 * One pill of the card strip.
 * @typedef {object} StripChat
 * @property {string} id        the row's id
 * @property {string} key       the row's chat key
 * @property {number | null} index  the row's ctrl+N number (1..10), null past ten
 * @property {string} title
 * @property {string | null} status
 * @property {string} terminal  the terminal to focus
 * @property {boolean} worktree the chat runs in a worktree of its repo, not the main checkout
 */
/**
 * The window's tab strip in Chats mode: the running, online chats of the card that holds the focused
 * terminal's chat, in the card's drawn order (nested rows right after their parent). `focusedTerminal`
 * is a terminal address (a row matches by `terminal` or any of `terminals`); addresses are not
 * unique across machines, so the first card holding it wins. null when no running online chat row
 * runs that terminal (a shell, an unlisted agent, an offline machine, nothing focused). The Archived
 * card is skipped: an archived chat is closed by definition (a running chat stays in its group), so
 * it has no pills. A row running in several terminals is one pill, on its first terminal.
 * @param {Card[]} cards  `build().cards`
 * @param {string | null | undefined} focusedTerminal
 * @returns {{ card: { id: string, title: string, kind: Card["kind"], machine: string }, chats: StripChat[] } | null}
 */
export declare function cardStrip(cards: Card[], focusedTerminal: string | null | undefined): {
    card: {
        id: string;
        title: string;
        kind: Card["kind"];
        machine: string;
    };
    chats: StripChat[];
} | null;
/**
 * The next (`dir` 1) or previous (`dir` -1) entry of `order`, wrapping. Nothing focused (null, or not in
 * the list): next is the first, previous the last. `same(a, b)` compares entries (default `===`);
 * `focused` is an entry or whatever `same` accepts. An empty list gives null.
 * @template T
 * @param {T[]} order
 * @param {any} focused
 * @param {number} dir  1 or -1
 * @param {(a: T, b: any) => boolean} [same]
 * @returns {T | null}
 */
export declare function stepChats<T>(order: T[], focused: any, dir: number, same?: (a: T, b: any) => boolean): T | null;
/**
 * Builds the Chats list.
 *
 * `machines` in the order to show them (usually the local machine first). `now`: ms, the caller's
 * clock. `days`: how far back closed conversations are listed (RECENT_DAYS; pass the same value
 * the sessions were fetched with, widened by "Show more" steps). `expanded`: ids of the cards the
 * person opened (a minimized group, Archived). `more`: card id -> how many closed conversations
 * are revealed (the "Show more" state; none before the first step). The caller keeps both and passes them in.
 *
 * Per machine (a group never mixes machines) the cards are: Pinned, the groups in the document's
 * order, the other automatic groups by most recent activity, then Archived (folded, with its
 * count). Running conversations are numbered 1..10 in that order across machines, folded cards
 * included; offline machines and closed conversations get no number.
 * @param {{ machines: MachineInput[], now: number, days?: number, expanded?: Iterable<string>, more?: Record<string, number> | Map<string, number> }} input
 * @returns {BuildResult}
 */
export declare function build({ machines, now, days, expanded, more }: {
    machines: MachineInput[];
    now: number;
    days?: number;
    expanded?: Iterable<string>;
    more?: Record<string, number> | Map<string, number>;
}): BuildResult;
