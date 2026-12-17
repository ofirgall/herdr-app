/** One place that maps a PR token kind (its `color` key) to an inline SVG icon: used by every PR renderer. */
import type { ComponentChildren } from "preact";

const ICONS: Record<string, ComponentChildren> = {
  conflict: <><path d="M12 3 2.5 20h19z" /><path d="M12 10v4M12 17.2v.1" /></>,
  approved: <><circle cx="12" cy="12" r="9" /><path d="m8 12.3 2.8 2.8L16.3 9.5" /></>,
  changes: <><circle cx="12" cy="12" r="9" /><path d="M8 12h8M12 8v8" transform="rotate(45 12 12)" /></>,
  review: <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="2.6" /></>,
  human_threads: <path d="M4 5h16v11H10l-5 4v-4H4z" />,
  bot_threads: <><rect x="4" y="8" width="16" height="11" rx="3" /><path d="M12 8V4M9 13v.1M15 13v.1" /></>,
  ci_pass: <><circle cx="12" cy="12" r="9" /><path d="m8 12.3 2.8 2.8L16.3 9.5" /></>,
  ci_fail: <><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></>,
  ci_run: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  queued: <path d="M4 6h16M4 12h16M4 18h10" />,
  merged: <><circle cx="6" cy="5.5" r="2.3" /><circle cx="6" cy="18.5" r="2.3" /><circle cx="18" cy="12" r="2.3" /><path d="M6 8v8M8 7.5c5 0 7 2 8 3" /></>,
};

/** The icon for a token's `color` key (`ci_fail`, `human_threads`, ...); `ci_pending` is `ci_run`. Null when unknown. */
export function PrIcon({ color }: { color?: string }) {
  const body = ICONS[color === "ci_pending" ? "ci_run" : color ?? ""];
  if (!body) return null;
  return (
    <svg class="pri" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{body}</svg>
  );
}

/** Icon kinds that exist (for tests). */
export const PR_ICON_KEYS = Object.keys(ICONS);
