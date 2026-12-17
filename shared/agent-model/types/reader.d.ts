/** UTF-8 byte length of a JS string (lone surrogates count as U+FFFD, 3 bytes). */
export declare function utf8Length(str: any): number;
/** `[cmd, args]` printing the file size, then up to maxBytes from byte `offset` (0-based). */
export declare function chunkCommand(path: any, offset: any, maxBytes: any): (string | any[])[];
/** `[cmd, args]` printing a file's birth time in epoch seconds, or null where `stat` has no such flag. */
export declare function birthCommand(platform: any, path: any): (string | any[])[];
/** Epoch ms from birthCommand output, or null when unknown (0 or -1: the filesystem keeps none). */
export declare function parseBirth(stdout: any): number;
/** Parses chunkCommand output: `{ size, lines, consumed }` (consumed = bytes up to the last newline). */
export declare function takeLines(stdout: any): {
    size: number;
    lines: any[];
    consumed: number;
    partial: number;
} | {
    partial?: undefined;
    size: number;
    lines: string[];
    consumed: number;
};
/**
 * read(path, state, sink?) -> { lines, state, reset }. state = { offset, size }.
 * reset is true when the file shrank (rewritten): the caller must drop what it
 * parsed so far; lines then hold the whole file.
 *
 * With a sink ({ reset(), lines(arr) }) each chunk goes to it as it is read and
 * the result's lines stay empty: a first read of a big transcript then never
 * holds more than one chunk. Mods share one script heap with a hard ceiling, and
 * a whole tens-of-MB backlog as lines, joined and re-split runs it out of memory.
 */
export declare function makeReader({ exec, readFile, platform, chunkBytes, windowsCapBytes, onNotice }: {
    chunkBytes?: number;
    exec: any;
    onNotice: any;
    platform: any;
    readFile: any;
    windowsCapBytes?: number;
}): {
    read: (path: any, state: any, sink: any) => Promise<{
        lines: any[];
        state: any;
        reset: boolean;
    }>;
};
