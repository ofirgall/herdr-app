/** A PR description as plain text: no HTML comments, images, code fences or markdown marks; at most `chars` characters. */
export declare function excerpt(markdown: any, chars?: number): string;
/** [{ login, state }] of a PR's reviewers: who reviewed plus who is requested (pending), without the author; changes, approved, commented, pending. */
export declare function reviewerList(pr: any): any[];
/** Coarse age of an ISO time (or ms): 5m, 2h, 3d; "now" under a minute; null when unknown. `now` is ms. */
export declare function ago(iso: any, now?: number): string;
/** "+120 −30 · 4 files", or null when the PR has no size facts. */
export declare function diffLine(pr: any): string;
/**
 * A PR title as words for a wrapping row: [{ text, ticket }], ticket the key ("DR-8639") when the
 * word holds one, else null. Punctuation around a key stays in its word ("chore(DR-8639):").
 * With `ticketBase` (a personal setting, e.g. "https://example.atlassian.net/browse/") a word with a
 * key also carries `url`: the base plus the key.
 */
export declare function titleWords(title: any, ticketBase: any): {
    text: string;
    ticket: string;
}[];
/** The PR's state: "merged", "closed", "queued", "draft" or "open". */
export declare function prState(pr: any): "closed" | "draft" | "merged" | "open" | "queued";
/** The PR's unresolved threads per reviewer: [{ who, bot, items }], people by most threads first
 *  (then name), every bot together last as { who: "bot", bot: true }. Null when the PR has no
 *  per-thread facts yet (a detail fetched before they existed). */
export declare function threadGroups(pr: any): {
    who: any;
    bot: boolean;
    items: any;
}[];
