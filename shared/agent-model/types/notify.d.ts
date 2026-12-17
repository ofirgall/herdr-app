/** Label on a watched terminal: `herdr.watch=1` while watched, written empty to unwatch. */
export declare const WATCH_LABEL = "herdr.watch";
export declare const DONE = "notify.done";
export declare const CMD = "notify.cmd";
/** Whether a terminal's labels mark it watched (non-empty `herdr.watch`). */
export declare const isWatched: (labels: any) => boolean;
/** The hook's state dir: `<home>/.local/state/herdr-notify`. */
export declare const stateDir: (home: any) => string;
/** Sentinel for a local terminal address; null for one on another machine (`vps/t3`). */
export declare function sentinel(home: any, terminal: any): string;
/** `notify.done` = "<seq>:<exit>" → { seq, status }; null when absent or malformed. */
export declare function parseDone(value: any): {
    seq: string;
    status: string;
};
/** "<space>|<tab>" for a terminal, as the TUI plugin titled it. */
export declare function titleFor(terminal: any, panes: any, spaces: any): string;
export declare function body(cmd: any, status: any): string;
