/** At most this many forks are listed on a card. */
export declare const MAX_FORKS = 8;
/** The tsv's rows, first row per child kept (the hook and a retry could both write). */
export declare function parseForks(tsv: any): any[];
/**
 * Session `id`'s parent ({ id, transcript }, or null) and forks (newest first, at most
 * MAX_FORKS; `more` counts the rest).
 */
export declare function lineageOf(rows: any, id: any): {
    parent: {
        id: any;
        transcript: any;
    };
    forks: any;
    more: number;
};
/** A linked chat's label: its title, else the start of its last prompt, else a short id. */
export declare function linkLabel(id: any, peek: any): any;
/** Whether a terminal runs session `id` (its `claude.transcript` label ends in `<id>.jsonl`). */
export declare function isRunning(id: any, terminals: any): any;
/** The fork lineage file under a machine's `<state>` folder (see `tools.parseMachineEnv`). */
export declare function forksFile(stateDir: any): string;
