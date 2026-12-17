export declare const MAX_OPEN = 25;
export declare const MAX_MERGED = 30;
export declare const MAX_REVIEW_THREADS = 30;
export declare const MAX_DETAILS_PER_DOCUMENT = 40;
export declare const MAX_ERROR_CHARS = 200;
export declare function isRateLimit(err: any): boolean;
export declare function searchQuery(slug: any, user: any): string;
export declare function mergedQuery(slug: any, user: any, since: any): string;
export declare function mergedWindowHours(props: any): number;
export declare function mergedSince(hours: any, now: any): string;
export declare function buildSearches(slugs: any, user: any, since: any): any;
export declare function listDocument(searches: any): string;
export declare function detailDocument(requests: any): string;
export declare function ghArgs(query: any): string[];
export declare function rateFrom(value: any): {
    remaining: any;
    reset_at: number;
};
export declare function rateFromRest(value: any): {
    remaining: any;
    reset_at: number;
};
export declare function parse(value: any, searches: any): {
    repos: {};
    rate: {
        remaining: any;
        reset_at: number;
    };
    viewer: any;
    fingerprints: {};
};
export declare function detailRequests(repos: any, fingerprints: any, cached: any, full: any): any[];
export declare const MAX_BODY_CHARS = 800;
export declare const MAX_COMMENT_CHARS = 400;
export declare const MAX_UNRESOLVED = 30;
export declare function parseDetails(value: any, requests: any, viewer: any): any;
export declare function detailOfPr(pr: any): {
    fingerprint: any;
    review: any;
    threads: {
        human: any;
        bot: any;
    };
    checks: any;
    body: any;
    additions: any;
    deletions: any;
    files: any;
    reviewers: any;
    requested: any;
    unresolved: any;
};
export declare function applyDetail(pr: any, detail: any): any;
