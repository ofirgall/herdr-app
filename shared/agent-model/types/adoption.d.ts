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
export type SpaceRow = {
    id?: string;
    machine?: string | null;
    tabs?: {
        id?: string;
    }[];
};
export type TerminalAt = TerminalLike & {
    cwd?: string | null;
    foreground?: {
        cwd?: string | null;
    } | null;
};
/**
 * Parent requests to record in `herdr.space-meta` (`withWorktreeSpace`): one entry for each space
 * that has no meta entry (a user's `root: true`, re-parent or earlier write wins), whose first
 * terminal carries `herdr.space.parent`, and whose parent is a listed space on the same machine.
 * Ids are the app's space ids (`<machine>/<id>` on another machine). `folder` is the linked
 * worktree the terminal stands in, when `checkouts` (`worktrees.parseWorktrees` of its repo) say
 * so; the entry then has it, as the worktree moves write it.
 * @param {any} meta the `herdr.space-meta` value
 * @param {SpaceRow[]} spaces the app's spaces
 * @param {TerminalAt[]} terminals every terminal, in the app's order
 * @param {{ path: string, main?: boolean }[]} [checkouts]
 * @returns {{ id: string, parent: string, folder?: string }[]}
 */
export declare function adoptionNesting(meta: any, spaces: SpaceRow[], terminals: TerminalAt[], checkouts?: {
    path: string;
    main?: boolean;
}[]): {
    id: string;
    parent: string;
    folder?: string;
}[];
/**
 * The spaces and tabs a labeled terminal will make once a desktop adopts it, by the rule of
 * `adopt_layout`: a terminal with a non-empty `herdr.space` and no pane yet joins that space; an
 * unknown space is made, named from `herdr.space.name` (else unnamed, called after `folder`, the
 * terminal's live folder); an unknown tab is made unselected, named from `herdr.tab.name` (else
 * unnamed); a known tab is split. Names come from the first terminal in address order (the order
 * reconcile adopts in) and only where something is made. A terminal with no `herdr.tab` is a tab
 * of its own, `adopt:tb:<terminal>`. Ids are the app's (`<machine>/<id>` on another machine).
 * @param {{ spaces?: (SpaceRow & { tabs?: { id?: string, panes?: any[] }[] })[], panes?: { terminal?: string | null }[] } | SpaceRow[] | null | undefined} layout
 *   the app's spaces (an array, or `{ spaces, panes }`); a terminal in `panes` is already placed
 * @param {TerminalAt[]} terminals
 * @returns {{ id: string, machine: string | null, exists: boolean, name: string | null, folder: string, tabs: { id: string, exists: boolean, name: string | null, terminals: string[] }[] }[]}
 */
export declare function pendingSpaces(layout: {
    spaces?: (SpaceRow & {
        tabs?: {
            id?: string;
            panes?: any[];
        }[];
    })[];
    panes?: {
        terminal?: string | null;
    }[];
} | SpaceRow[] | null | undefined, terminals: TerminalAt[]): {
    id: string;
    machine: string | null;
    exists: boolean;
    name: string | null;
    folder: string;
    tabs: {
        id: string;
        exists: boolean;
        name: string | null;
        terminals: string[];
    }[];
}[];
