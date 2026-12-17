export declare function slugFromRemote(url: any): string;
export declare function dedupe(slugs: any): any[];
export declare const FULL_REFRESH_MS: number;
export declare const REMOTE_TTL_MS: number;
export declare function pollIntervalMs(props: any): number;
export declare function makePoller({ exec, doc, now }: {
    doc: any;
    exec: any;
    now: any;
}): {
    cycle: ({ me, spaces, props }: {
        me: any;
        props: any;
        spaces: any;
    }) => Promise<{
        polled: boolean;
        delayMs: number;
        events: any[];
        error: string;
        value?: undefined;
    } | {
        polled: boolean;
        delayMs: number;
        events: any[];
        error?: undefined;
        value?: undefined;
    } | {
        polled: boolean;
        delayMs: any;
        events: any[];
        error: any;
        value: any;
    }>;
};
