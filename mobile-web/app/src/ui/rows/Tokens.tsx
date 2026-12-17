import type { PrInfo, PrToken, StatusCount } from "../../model/tree-types";
import { openPrSheet } from "../sheets/PrSheet";
import { PrIcon } from "../pr-icons";

/** A tap on a nested control must not open the row under it. */
export const stop = (e: Event) => e.stopPropagation();

export function openLink(url: string): void {
  try { window.open(url, "_blank", "noopener,noreferrer"); } catch { /* blocked: nothing to do */ }
}

/** `owner/repo` of a GitHub PR url; "" when the url says nothing. */
export function prRepo(url: string | null | undefined): string {
  return /github\.com\/([^/]+\/[^/]+)\/pull\/\d+/.exec(url ?? "")?.[1] ?? "";
}

const colorVar = (c: string | undefined) => `c-${(c ?? "id").replace(/_/g, "-")}`;

/** A branch's PR: glyphs, then `#N` (which opens the PR sheet). */
export function PrTokens({ pr, machineId }: { pr: PrInfo; machineId: string }) {
  return (
    <span class="pr-tokens">
      {pr.tokens.map((t: PrToken, i) =>
        t.kind === "id" ? (
          <button key={i} class="tok id" title={t.tip} aria-label={`Pull request ${pr.number}`}
            onPointerDown={stop} onClick={(e) => { e.stopPropagation(); openPrSheet({ machineId, repo: prRepo(pr.url ?? t.url), number: pr.number }); }}>
            {t.text}
          </button>
        ) : (
          <span key={i} class={`tok ${colorVar(t.color)} ${t.pulse ? "pulse" : ""}`} title={t.tip} aria-label={t.tip}><PrIcon color={t.color} />{t.text}{t.count ? <i>{t.count}</i> : null}</span>
        ))}
    </span>
  );
}

/** Tokens with a web link (`herdr.link.*`, space `links`): each opens its URL by itself. */
export function LinkTokens({ links }: { links?: Record<string, string> }) {
  const list = Object.entries(links ?? {});
  if (!list.length) return null;
  return (
    <span class="link-tokens">
      {list.map(([token, url]) => (
        <button key={token} class="tok link" title={url} aria-label={`Open ${token}`} onPointerDown={stop} onClick={(e) => { e.stopPropagation(); openLink(url); }}>{token}</button>
      ))}
    </span>
  );
}

const WORD: Record<string, string> = { blocked: "blocked", working: "working", done: "done", idle: "idle" };

/** Dot and count per status, most urgent first: what a folded node still says about its insides. */
export function StatusCounts({ counts }: { counts: readonly StatusCount[] }) {
  if (!counts.length) return null;
  return (
    <span class="counts">
      {counts.map((c) => (
        <span key={c.status} class={`count ${c.status}`} aria-label={`${c.count} ${WORD[c.status]}`}><i class="cdot" />{c.count}</span>
      ))}
    </span>
  );
}
