export type DocRead = {
    value: any;
    version: number;
};
/** @typedef {{ value: any, version: number }} DocRead */
export declare const DOCS: {
    spaceMeta: {
        name: string;
        legacy: string;
    };
    pullRequests: {
        name: string;
        legacy: string;
    };
    conversations: {
        name: string;
        legacy: any;
    };
};
/**
 * Which document to read: the `herdr.*` one once it has ever been written
 * (version > 0), else the legacy one when it holds a value, else nothing. A document without a
 * legacy name is read with `legacy` null.
 * @param {DocRead | null | undefined} current
 * @param {DocRead | null | undefined} legacy
 * @returns {{ value: any, source: "herdr" | "legacy" | "none" }}
 */
export declare function pick(current: DocRead | null | undefined, legacy: DocRead | null | undefined): {
    value: any;
    source: "herdr" | "legacy" | "none";
};
/**
 * Whether a client that knows schema version `knownV` may write over `value`:
 * a document with a higher `v` was written by a newer client and is left alone.
 * @param {any} value
 * @param {number} knownV
 */
export declare function canWrite(value: any, knownV: number): boolean;
/**
 * Copies the legacy document into the `herdr.*` one when that has never been
 * written, with a create-only write (version 0): a conflict means another
 * window created it first, which counts as done. A document with no legacy name has nothing to copy
 * ("nothing", and no read of a null name: core rejects it).
 * @param {{ get(name: string): Promise<DocRead>, set(name: string, value: any, version: number): Promise<{ version: number }> }} doc
 * @param {keyof typeof DOCS} key
 * @returns {Promise<"copied" | "exists" | "nothing">}
 */
export declare function migrate(doc: {
    get(name: string): Promise<DocRead>;
    set(name: string, value: any, version: number): Promise<{
        version: number;
    }>;
}, key: keyof typeof DOCS): Promise<"copied" | "exists" | "nothing">;
