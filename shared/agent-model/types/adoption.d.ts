/** Label names of the adoption contract. */
export declare const LABELS: {
    space: string;
    tab: string;
    spaceName: string;
    tabName: string;
    parent: string;
    fresh: string;
};
/**
 * A new space/tab id: `m<base36 ms><4 random base36>`. Never starts with `adopt:`
 * (the app's own derived ids do), and two ids minted in one millisecond differ.
 * @param {number} [now] epoch ms
 * @param {() => number} [random] in [0, 1)
 * @returns {string}
 */
export declare function newAdoptionId(now?: number, random?: () => number): string;
/**
 * The label map for a terminal that should join (or make) a space. Empty optional
 * values are left out. `herdr.placed` is never in it: that is the app's own.
 * `fresh` is who made a new space (for example `"phone"`), written as `herdr.fresh`;
 * pass it only for the first terminal of a space the client mints.
 * @param {{ space: string, tab?: string, spaceName?: string, tabName?: string, parent?: string, fresh?: string }} spec
 * @returns {{ [label: string]: string }}
 */
export declare function adoptionLabels({ space, tab, spaceName, tabName, parent, fresh }: {
    space: string;
    tab?: string;
    spaceName?: string;
    tabName?: string;
    parent?: string;
    fresh?: string;
}): {
    [label: string]: string;
};
/** Whether a terminal's labels mark its space new (non-empty `herdr.fresh`). @param {{ [label: string]: string } | null | undefined} labels */
export declare const isFresh: (labels: {
    [label: string]: string;
} | null | undefined) => boolean;
export type TerminalLike = {
    id?: string;
    address?: string;
    machine?: string | null;
    labels?: {
        [label: string]: string;
    } | null;
};
/**
 * The spaces that are new, with the addresses of the terminals carrying the mark.
 * A space key is the terminal's `herdr.space`, prefixed `<machine>/` for a terminal
 * on another machine, as the app shows space ids. A space is new while any of its
 * terminals carries `herdr.fresh`.
 * @param {TerminalLike[]} terminals
 * @returns {{ [space: string]: string[] }}
 */
export declare function freshSpaces(terminals: TerminalLike[]): {
    [space: string]: string[];
};
/**
 * The addresses whose mark to clear (`hc label <address> herdr.fresh=`) once
 * `activeSpace` is the space shown: that space's, or `[]` when it isn't new.
 * @param {{ [space: string]: string[] }} fresh `freshSpaces` output
 * @param {string | null | undefined} activeSpace
 * @returns {string[]}
 */
export declare function seenFresh(fresh: {
    [space: string]: string[];
}, activeSpace: string | null | undefined): string[];
