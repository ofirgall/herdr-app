export declare const DONE_LINGER_MS = 30000;
export declare class ShellLog {
    _shells: any[];
    _index: Map<any, any>;
    _pending: Map<any, any>;
    _orphans: Map<any, any>;
    _recent: Map<any, any>;
    constructor();
    reset(): void;
    records(): any[];
    feed(text: any): boolean;
    feedLines(lines: any): boolean;
    _line(line: any): boolean;
    _remember(line: any): void;
    _startFrom(b: any): {
        command: any;
        description: any;
        kind: string;
    };
    _recover(toolUseId: any): {
        command: any;
        description: any;
        kind: string;
    };
    _toolUse(value: any): boolean;
    _toolResult(value: any, at: any): boolean;
    _stopped(value: any, at: any): boolean;
    _end(id: any, status: any, at: any): boolean;
    _start(id: any, start: any, at: any): boolean;
    _notifications(text: any, at: any): boolean;
}
export declare function reconcileShells({ previous, records, parentLive, sessionObservedAt, now, lingerMs, }: {
    lingerMs?: number;
    now: any;
    parentLive: any;
    previous?: any[];
    records?: any[];
    sessionObservedAt?: any;
}): any;
export declare function reconcileShellHistory({ records, parentLive, sessionObservedAt }: {
    parentLive: any;
    records?: any[];
    sessionObservedAt?: any;
}): any;
export declare function pruneDoneShells(list: any, now: any, lingerMs?: number): any;
