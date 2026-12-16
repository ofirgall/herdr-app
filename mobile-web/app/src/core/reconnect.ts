/** Reconnect timing and the page-visibility source (injectable for tests). */

/** Exponential backoff: 1 s, 2 s, 4 s ... capped at 30 s, each reduced by up to 20% of random jitter (never above the cap). */
export class Backoff {
  private attempt = 0;
  constructor(
    private baseMs = 1000,
    private capMs = 30000,
    private random: () => number = Math.random,
  ) {}

  /** The wait before the next attempt; each call grows it. */
  next(): number {
    const nominal = Math.min(this.capMs, this.baseMs * 2 ** this.attempt);
    this.attempt = Math.min(this.attempt + 1, 30);
    return Math.round(nominal * (1 - 0.2 * this.random()));
  }

  reset(): void {
    this.attempt = 0;
  }
}

/** Whether the app is in front of the person, and when that changes. */
export interface VisibilitySource {
  visible(): boolean;
  subscribe(cb: (visible: boolean) => void): () => void;
}

/** The Page Visibility API (always visible where there is no `document`). */
export function documentVisibility(doc: Document | undefined = globalThis.document): VisibilitySource {
  if (!doc) return { visible: () => true, subscribe: () => () => {} };
  return {
    visible: () => doc.visibilityState !== "hidden",
    subscribe(cb) {
      const on = () => cb(doc.visibilityState !== "hidden");
      doc.addEventListener("visibilitychange", on);
      return () => doc.removeEventListener("visibilitychange", on);
    },
  };
}
