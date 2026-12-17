/** Where a machine keeps its session launch modes, under its `<state>` folder. */
export declare const sessionsFile: (stateDir: any) => string;
/** Session id → "sidekick" | "bare" from claude-sessions.tsv (the SessionStart hook's); first wins. */
export declare function parseModes(tsv: any): Map<any, any>;
/** The terminal running a Claude session: its claude.transcript label ends in `<id>.jsonl`. Only
 *  terminals of `machine` count (absent: this computer's, the ones with no `machine`). */
/** @param {string} id @param {any[]} [terminals] @param {{ machine?: string | null }} [opts] */
export declare function runningTerminal(id: string, terminals?: any[], { machine }?: {
    machine?: string | null;
}): any;
/**
 * What Enter does with a session:
 *  - { focus: terminal } when a terminal already runs it;
 *  - else { folder, argv } for space.new, in the session's folder ($HOME when gone), launched
 *    the way it ran. fr's Claude commands are `claude …`, `env -u CLAUDE_CONFIG_DIR claude …`
 *    (the default store while the env points at a cswap profile) and `cswap run <account> -- …`,
 *    all ending in `--resume <id>`. One that ran as a KoalaVim sidekick (or wasn't recorded,
 *    as almost every Claude session here runs in kv) reopens under `kv --ai --`, kv as its
 *    parent; one recorded "bare" keeps fr's command. Other agents keep fr's command.
 * @param {any} session
 * @param {{ terminals?: any[], modes?: Map<string, string>, folderExists?: (dir: string) => boolean, home?: string, machine?: string | null }} [opts]
 */
export declare function plan(session: any, { terminals, modes, folderExists, home, machine }?: {
    terminals?: any[];
    modes?: Map<string, string>;
    folderExists?: (dir: string) => boolean;
    home?: string;
    machine?: string | null;
}): {
    folder: any;
    argv: any;
    focus?: undefined;
} | {
    folder?: undefined;
    argv?: undefined;
    focus: any;
};
