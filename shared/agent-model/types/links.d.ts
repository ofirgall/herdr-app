export declare const LINK_PREFIX = "herdr.link.";
export declare const LEGACY_LINK_PREFIX = "ofir.link.";
/**
 * True only for http: or https: URLs with a host and no whitespace or control characters.
 * @param {unknown} s
 * @returns {boolean}
 */
export declare function isWebUrl(s: unknown): boolean;
/**
 * Web links of a terminal from its labels: token -> URL. `herdr.link.<token>` wins over the legacy
 * `ofir.link.<token>` for the same token (even when the winner is empty or unsafe: it removes the
 * link); non-web URLs are dropped.
 * @param {Record<string, string> | null | undefined} labels
 * @returns {Record<string, string>}
 */
export declare function agentLinks(labels: Record<string, string> | null | undefined): Record<string, string>;
