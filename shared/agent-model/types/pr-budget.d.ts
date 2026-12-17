export declare const LOW_BUDGET = 500;
export declare const REFILL_GRACE_MS = 5000;
export declare const BACKOFF_BASE_MS = 60000;
export declare const BACKOFF_MAX_MS: number;
export declare function nextDelay({ intervalMs, rate, limited, failed, backoffSteps, now }: {
    backoffSteps: any;
    failed: any;
    intervalMs: any;
    limited: any;
    now: any;
    rate: any;
}): {
    delayMs: number;
    notice: string;
    backoffSteps: any;
} | {
    delayMs: any;
    notice: any;
    backoffSteps: number;
};
