/** One reviewer's open threads (ux-spec 4.3): header "login · N unresolved", up to 8, "N more". */
import { threadGroups } from "@herdr/agent-model/pr-peek.js";
import { Sheet } from "../components";
import { opener } from "../git";
import { useNow, useSubscription } from "../hooks";
import { findPr, reviewerThreads } from "../../model/prs";
import { useServices } from "../services";
import { closeSheet, openSheet } from "../sheets";

/** `who`: a login, or "bot" for all bots; default the reviewer with the most open threads. */
export interface ThreadsSheetIds { machineId: string; repo: string; number: number; who?: string }

export function ThreadsSheet({ machineId, repo, number, who }: ThreadsSheetIds) {
  const { machines } = useServices();
  useSubscription(machines);
  const now = useNow();
  const found = findPr(machines.get(machineId)?.state.prs, number, repo);
  const groups = found ? (threadGroups(found.pr) as { who: string }[] | null) : null;
  const t = found ? reviewerThreads(found.pr, who ?? groups?.[0]?.who ?? "", now) : null;
  if (!found || !t) {
    // Without per-thread data: the counts only.
    const th = found?.pr?.threads ?? {};
    const parts = [th.human > 0 ? `${th.human} ${th.human === 1 ? "thread" : "threads"}` : "", th.bot > 0 ? `${th.bot} bot` : ""].filter(Boolean);
    return (
      <Sheet label="Threads" onClose={closeSheet}>
        <h2>Threads</h2>
        <p class="muted">{parts.join(" · ") || "No open threads."}</p>
      </Sheet>
    );
  }
  return (
    <Sheet label="Threads" onClose={closeSheet}>
      <h2>{t.header}</h2>
      <div class="pr-threads">
        {t.threads.map((th, i) => (
          <button key={i} class="pr-thread" onClick={() => th.url && opener.open(th.url)} disabled={!th.url}>
            <div class="head"><b>{th.author}</b>{th.path ? <span>{th.path}</span> : null}{th.replies ? <span>{th.replies}</span> : null}{th.age ? <span>{th.age}</span> : null}</div>
            <div class="bubble">{th.body}</div>
          </button>
        ))}
      </div>
      {t.more ? <div class="pr-note">{t.more} more</div> : null}
    </Sheet>
  );
}

export function openThreadsSheet(ids: ThreadsSheetIds): void {
  openSheet(<ThreadsSheet {...ids} />);
}
