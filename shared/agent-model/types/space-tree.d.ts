/**
 * @template T
 * @param {T[]} items
 * @param {{ idOf: (item: T) => string, gitOf: (item: T) => ({ repo: any, linked?: boolean } | null | undefined), parentOf?: (item: T) => (string | false | null | undefined) }} fns
 * @returns {{ item: T, depth: number, last: boolean, parent: string | null }[]}
 *
 * nestSpaces(items, { idOf, gitOf, parentOf }) -> [{ item, depth, last, parent }] in display order.
 *
 * A space whose `parentOf(item)` is false stays a root (dragged out of its nesting). Otherwise
 * a space hangs under the space `parentOf(item)` names (a worktree an agent moved into, made a
 * space of its own under the space it started in), when that space is listed and no loop
 * forms; otherwise a linked worktree hangs under the first main checkout of its repo; the
 * rest are roots. Children keep the items' order. `last`: the last among its siblings
 * (roots: true, as a main space closes its own group).
 */
export declare function nestSpaces<T>(items: T[], { idOf, gitOf, parentOf }: {
    idOf: (item: T) => string;
    gitOf: (item: T) => ({
        repo: any;
        linked?: boolean;
    } | null | undefined);
    parentOf?: (item: T) => (string | false | null | undefined);
}): {
    item: T;
    depth: number;
    last: boolean;
    parent: string | null;
}[];
