import { useMemo } from "preact/hooks";
import { GROUP_ORDER, groupRows, targetKey, type AgentRow as InboxRow, type MachineSession } from "../../core";
import { MachineBanners } from "../components";
import { AgentRow, viewOfInbox } from "../rows/AgentRow";
import { agentNodes } from "../tree-locate";
import { gitSource } from "../git";
import { useTree } from "../use-tree";
import { GROUP_LABEL } from "../format";
import { useNow, useSubscription } from "../hooks";
import { hrefOf } from "../route";
import { useServices } from "../services";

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

export function AgentsScreen() {
  const { machines, store } = useServices();
  useSubscription(machines);
  useSubscription(store);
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
  const groups = groupRows(rows);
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
      {!rows.length ? (
        <div class="empty">
          <div class="big">No agents running</div>
          <div>Agents started on {chip ? chip.name : "your machines"} show up here.</div>
          <a class="btn primary" href={hrefOf({ name: "new" })}>Start an agent</a>
        </div>
      ) : (
        GROUP_ORDER.map((g) => {
          const list = groups[g];
          if (!list.length) return null;
          const pinned = list.filter((r) => r.pinned).length;
          return (
            <section class="group" key={g} aria-label={GROUP_LABEL[g]}>
              <div class="group-head">
                <span>{GROUP_LABEL[g]}</span>
                <span class="count">{list.length}</span>
                {pinned ? <span class="pins">{pinned} pinned</span> : null}
              </div>
              <div class="rows">
                {list.map((r) => <AgentRow key={`${r.machineId}/${r.address}`} variant="inbox" now={now} view={viewOfInbox(r, nodes.get(`${r.machineId}/${r.address}`))} />)}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
