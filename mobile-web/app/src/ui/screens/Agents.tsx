import { useEffect, useMemo } from "preact/hooks";
import { GROUP_ORDER, groupRows, targetKey, type AgentRow as InboxRow, type MachineSession } from "../../core";
import { MachineBanners } from "../components";
import { AgentRow, viewOfInbox } from "../rows/AgentRow";
import { agentNodes } from "../tree-locate";
import { gitSource } from "../git";
import { useTree } from "../use-tree";
import { GROUP_LABEL, spaceTab } from "../format";
import { useNow, useSubscription } from "../hooks";
import { hrefOf, navigate, terminalHref } from "../route";
import { useServices } from "../services";
import { usePins } from "../use-pins";
import { estimateTermSize } from "../format";
import { toast } from "../toasts";
import { startAgent } from "../../core";
import { commandLine, dismiss, dismissedKeys, failedNow, rememberJobs, storedJobs, watchedDone, type FailedJob, type WatchedDone } from "../inbox-extra";

export const FILTER_PREF = "inbox.machine";

/** A machine filter chip: a stored machine, or a machine its core reaches (`on`). */
export interface MachineChip { key: string; name: string; sessionId: string; on?: string }

/** One chip per stored machine, each followed by the machines its core reaches that are up or have agents. */
export function machineChips(sessions: readonly MachineSession[], rows: readonly InboxRow[]): MachineChip[] {
  const out: MachineChip[] = [];
  for (const s of sessions) {
    const id = s.config.id;
    out.push({ key: id, name: s.config.name, sessionId: id });
    const names = [
      ...s.state.remotes.filter((m) => m.connected).map((m) => m.name),
      ...rows.filter((r) => r.machineId === id && r.origin).map((r) => r.origin!),
    ];
    for (const on of [...new Set(names)]) {
      if (sessions.some((x) => x.config.name === on)) continue;
      out.push({ key: targetKey(id, on), name: on, sessionId: id, on });
    }
  }
  return out;
}

/** A stored machine's chip also takes the forwarded copies of its agents (shown while it is down). */
const inChip = (c: MachineChip) => (r: InboxRow) =>
  c.on ? r.machineId === c.sessionId && r.origin === c.on : (r.machineId === c.sessionId && !r.origin) || r.origin === c.name;

/** A failed ez job as a Needs-you row: the error, View log (only with a log path), Dismiss. */
function JobRow({ job, onViewLog, onDismiss }: { job: FailedJob; onViewLog: () => void; onDismiss: () => void }) {
  return (
    <div class="arow-wrap inbox xrow needs-you" data-testid="job-row">
      <div class="xrow-main">
        <div class="xrow-line1"><span class="xmark bad" aria-hidden="true">✕</span><span class="xname">Couldn't create {spaceTab(job.name)}</span></div>
        <div class="xrow-line2">{job.error || "The ez job failed."}</div>
      </div>
      <div class="xrow-actions">
        {job.log ? <button class="btn small" onClick={onViewLog}>View log</button> : null}
        <button class="btn small" onClick={onDismiss}>Dismiss</button>
      </div>
    </div>
  );
}

/** A watched command that finished: non-zero is Needs you, zero is Done. */
function CommandRow({ w, onOpen, onDismiss }: { w: WatchedDone; onOpen: () => void; onDismiss: () => void }) {
  const bad = w.exit !== 0;
  return (
    <div class={`arow-wrap inbox xrow ${bad ? "needs-you" : "done"}`} data-testid="command-row">
      <div class="xrow-main">
        <div class="xrow-line1"><span class={`xmark ${bad ? "bad" : "ok"}`} aria-hidden="true">{bad ? "✕" : "✓"}</span><span class="xname">{spaceTab(w.title)}</span></div>
        <div class="xrow-line2 mono">{commandLine(w)}</div>
      </div>
      <div class="xrow-actions">
        <button class="btn small" onClick={onOpen}>Open</button>
        <button class="btn small" onClick={onDismiss}>Dismiss</button>
      </div>
    </div>
  );
}

export function AgentsScreen() {
  const { machines, store, hostData } = useServices();
  useSubscription(machines);
  useSubscription(store);
  // Failed ez jobs stay on this device until dismissed (a toast is missed in a pocket).
  const failedCreates = hostData?.creates.value;
  const lastJob = hostData?.lastJob.value;
  useEffect(() => {
    rememberJobs(store, failedNow(failedCreates ?? [], lastJob, Date.now()));
  }, [store, failedCreates, lastJob]);
  const now = useNow();
  const sessions = machines.list();
  const tree = useTree(sessions, { git: gitSource.value });
  const nodes = useMemo(() => agentNodes(tree), [tree]);
  const all = machines.inbox();
  const chips = machineChips(sessions, all);
  const stored = store.getPref(FILTER_PREF);
  const chip = stored ? chips.find((c) => c.key === stored) : undefined;
  const filter = chip?.key;
  const rows = chip ? all.filter(inChip(chip)) : all;
  // Pins are the conversations' own, in herdr.conversations (not the old label): pinned first within a group.
  const pins = usePins();
  const groups = groupRows(rows.map((r) => ({ ...r, pinned: pins.pinned(r.machineId, r.address) })));
  const dismissed = dismissedKeys(store);
  const jobs = chip ? [] : storedJobs(store).filter((j) => !dismissed.has(`job:${j.id}`));
  const watched = watchedDone(chip ? sessions.filter((x) => x.config.id === chip.sessionId) : sessions, dismissed);
  const extra: Record<"needs-you" | "done", { jobs: FailedJob[]; cmds: WatchedDone[] }> = {
    "needs-you": { jobs, cmds: watched.filter((w) => w.exit !== 0) },
    done: { jobs: [], cmds: watched.filter((w) => w.exit === 0) },
  };
  const hasExtra = jobs.length + watched.length > 0;
  const viewLog = async (j: FailedJob) => {
    const s = sessions.find((x) => x.config.name === hostData?.machine.value && x.state.status.kind === "connected") ?? sessions.find((x) => x.state.status.kind === "connected");
    if (!s || !j.log) return toast("Connect to your computer to open the log.", { error: true });
    try {
      const address = await startAgent(s, { program: "less", prompt: j.log, cwd: j.repo ?? "", ...estimateTermSize(window.innerWidth, window.innerHeight) });
      navigate(terminalHref(s.config.id, address));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { error: true });
    }
  };
  const shown = chip ? sessions.filter((s) => s.config.id === chip.sessionId) : sessions;

  if (!sessions.length) {
    return (
      <div class="screen with-tabs">
        <h1 class="screen-title">Inbox</h1>
        <div class="empty">
          <div class="big">No machines yet</div>
          <div>Add a machine that runs herdr-core to see its agents here.</div>
          <a class="btn primary" href={hrefOf({ name: "add-machine" })}>Add machine</a>
        </div>
      </div>
    );
  }

  return (
    <div class="screen with-tabs">
      <h1 class="screen-title">Inbox</h1>
      {chips.length > 1 || filter ? (
        <div class="chips" role="radiogroup" aria-label="Machine filter">
          <button class={`chip ${!filter ? "on" : ""}`} role="radio" aria-checked={!filter} onClick={() => store.setPref(FILTER_PREF, undefined)}>All</button>
          {chips.map((c) => (
            <button key={c.key} class={`chip ${filter === c.key ? "on" : ""}`} role="radio" aria-checked={filter === c.key} onClick={() => store.setPref(FILTER_PREF, c.key)}>
              {c.name}
            </button>
          ))}
        </div>
      ) : null}
      <MachineBanners sessions={shown} />
      {!rows.length && !hasExtra ? (
        <div class="empty">
          <div class="big">No agents running</div>
          <div>Agents started on {chip ? chip.name : "your machines"} show up here.</div>
          <a class="btn primary" href={hrefOf({ name: "new" })}>Start an agent</a>
        </div>
      ) : (
        GROUP_ORDER.map((g) => {
          const list = groups[g];
          const more = g === "needs-you" || g === "done" ? extra[g] : undefined;
          const nExtra = (more?.jobs.length ?? 0) + (more?.cmds.length ?? 0);
          if (!list.length && !nExtra) return null;
          const pinned = list.filter((r) => r.pinned).length;
          return (
            <section class="group" key={g} aria-label={GROUP_LABEL[g]}>
              <div class="group-head">
                <span>{GROUP_LABEL[g]}</span>
                <span class="count">{list.length + nExtra}</span>
                {pinned ? <span class="pins">{pinned} pinned</span> : null}
              </div>
              <div class="rows">
                {more?.jobs.map((j) => <JobRow key={`job:${j.id}`} job={j} onViewLog={() => void viewLog(j)} onDismiss={() => dismiss(store, `job:${j.id}`)} />)}
                {more?.cmds.map((w) => (
                  <CommandRow key={w.key} w={w} onOpen={() => { dismiss(store, w.key); navigate(terminalHref(w.machineId, w.address)); }} onDismiss={() => dismiss(store, w.key)} />
                ))}
                {list.map((r) => <AgentRow key={`${r.machineId}/${r.address}`} variant="inbox" now={now} view={viewOfInbox(r, nodes.get(`${r.machineId}/${r.address}`))} />)}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
