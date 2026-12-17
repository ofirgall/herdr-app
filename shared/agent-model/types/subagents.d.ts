export declare const DONE_LINGER_MS = 30000;
export declare function subagentDir(transcript: any): string;
export declare function metaId(fileName: any): any;
export declare function parseMeta(id: any, text: any, times: any): {
    id: any;
    kind: string;
    description: string;
    toolUseId: any;
    spawnDepth: any;
    background: boolean;
    finished: boolean;
    createdAt: any;
    startedAt: any;
    endedAt: any;
};
export declare function recordTimes(metaStat: any, transcriptStat: any, finished: any): {
    createdAt: any;
    startedAt: any;
    endedAt: any;
};
export declare function statCommand(platform: any, dir: any): (string | any[])[];
export declare function parseStat(stdout: any): Map<any, any>;
export declare function needsAttribution(rec: any): boolean;
export declare function grepArgs(records: any, dir: any): (string | any[])[];
export declare function parentsFromGrep(stdout: any, records: any): Map<any, any>;
export declare function reconcile({ previous, records, parentLive, sessionObservedAt, parents, now }: {
    now: any;
    parentLive: any;
    parents: any;
    previous?: any[];
    records?: any[];
    sessionObservedAt?: any;
}): any;
export declare function reconcileHistory({ records, parentLive, sessionObservedAt, parents }: {
    parentLive: any;
    parents: any;
    records?: any[];
    sessionObservedAt?: any;
}): any;
export declare function pruneDone(list: any, now: any, lingerMs?: number): any;
export { reconcileHistory as history, pruneDone as prune };
