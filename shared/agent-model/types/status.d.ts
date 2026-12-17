/** Most urgent first. Not the app's own tab.status order. */
export declare const URGENCY: string[];
/** The "done" green every client uses. */
export declare const DONE_COLOR = "#3fb97f";
/**
 * The most urgent status (blocked > working > done > idle), or null when none qualifies.
 * @param {string[] | undefined} statuses
 * @returns {string | null}
 */
export declare function mostUrgent(statuses: string[] | undefined): string | null;
/**
 * Status counts of a space's agents, most urgent first.
 * @param {{ status?: string | null }[]} agents
 * @returns {{ status: string, count: number }[]}
 */
export declare function statusSummary(agents: {
    status?: string | null;
}[]): {
    status: string;
    count: number;
}[];
/**
 * An agent terminal's codediff review progress from the `codediff.left` / `codediff.total` labels:
 * `{ left, total }`, or null without a review open.
 * @param {Record<string, string> | null | undefined} labels
 * @returns {{ left: number, total: number } | null}
 */
export declare function reviewProgress(labels: Record<string, string> | null | undefined): {
    left: number;
    total: number;
} | null;
/**
 * Where an agent shows, by `docs/labels.md`: `blocked`/`error` → "needs-you"; `working` →
 * "working"; otherwise "done" when `turn > herdr.seen`, else "idle". Without a usable
 * `herdr.seen` label (a missing label is not 0) the answer is null: use your own seen rules.
 * @param {{ status?: string | null, turn?: number | null, labels?: Record<string, string> | null }} agent
 * @returns {"needs-you" | "working" | "done" | "idle" | null}
 */
export declare function inboxGroup({ status, turn, labels }?: {
    status?: string | null;
    turn?: number | null;
    labels?: Record<string, string> | null;
}): "needs-you" | "working" | "done" | "idle" | null;
/**
 * Pinned: `herdr.pinned` present and non-empty.
 * @param {Record<string, string> | null | undefined} labels
 * @returns {boolean}
 */
export declare function isPinned(labels: Record<string, string> | null | undefined): boolean;
