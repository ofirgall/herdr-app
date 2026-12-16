import { useState } from "preact/hooks";
import { GROUP_ORDER, groupRows, rowMachine, targetKey, type AgentRow, type MachineSession } from "../../core";
import { Icon, MachineBanners, Sheet, StatusMark } from "../components";
import { ago, GROUP_LABEL } from "../format";
import { longPress, useNow, useSubscription } from "../hooks";
import { hrefOf, navigate, terminalHref } from "../route";
import { useServices } from "../services";

export const FILTER_PREF = "inbox.machine";

/** A machine filter chip: a stored machine, or a machine its core reaches (`on`). */
export interface MachineChip { key: string; name: string; sessionId: string; on?: string }

/** One chip per stored machine, each followed by the machines its core reaches that are up or have agents. */
export function machineChips(sessions: readonly MachineSession[], rows: readonly AgentRow[]): MachineChip[] {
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
const inChip = (c: MachineChip) => (r: AgentRow) =>
  c.on ? r.machineId === c.sessionId && r.origin === c.on : (r.machineId === c.sessionId && !r.origin) || r.origin === c.name;

export function AgentsScreen() {
  const { machines, store } = useServices();
  useSubscription(machines);
  useSubscription(store);
  const now = useNow();
  const [menu, setMenu] = useState<AgentRow | null>(null);
  const sessions = machines.list();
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
        <h1 class="screen-title">Agents</h1>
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
      <h1 class="screen-title">Agents</h1>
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
                {list.map((r) => <Row key={`${r.machineId}/${r.address}`} row={r} now={now} onMenu={() => setMenu(r)} />)}
              </div>
            </section>
          );
        })
      )}
      {menu ? <RowMenu row={menu} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}

function Row({ row, now, onMenu }: { row: AgentRow; now: number; onMenu: () => void }) {
  const press = longPress(onMenu);
  const time = ago(row.since, now);
  return (
    <div
      class={`row ${row.group} ${row.child ? "child" : ""}`}
      role="link"
      tabIndex={0}
      data-address={row.address}
      onClick={() => { if (!press.consumed()) navigate(terminalHref(row.machineId, row.address)); }}
      onKeyDown={(e) => { if (e.key === "Enter") navigate(terminalHref(row.machineId, row.address)); }}
      onPointerDown={press.onPointerDown}
      onPointerUp={press.onPointerUp}
      onPointerLeave={press.onPointerLeave}
      onPointerCancel={press.onPointerCancel}
      onContextMenu={press.onContextMenu}
    >
      <StatusMark group={row.group} />
      <div class="body">
        <div class="line1">
          {row.program || "agent"} <span class="muted">·</span> <span class="place">{row.place || row.address}</span>
          {row.pinned ? Icon.pin(true) : null}
        </div>
        <div class="line2">{rowMachine(row)}{time ? ` · ${time}` : ""}</div>
        {row.group === "needs-you" && row.title ? <div class="line3">{row.title}</div> : null}
      </div>
      <button class="more" aria-label={`Actions for ${row.program} ${row.place}`} onClick={(e) => { e.stopPropagation(); onMenu(); }} onPointerDown={(e) => e.stopPropagation()}>
        {Icon.more()}
      </button>
    </div>
  );
}

function RowMenu({ row, onClose }: { row: AgentRow; onClose: () => void }) {
  const { machines } = useServices();
  const session = machines.get(row.machineId);
  const connected = session?.state.status.kind === "connected";
  const act = (f: () => unknown) => () => {
    try { void Promise.resolve(f()).catch((e) => console.warn(e)); } finally { onClose(); }
  };
  return (
    <Sheet label="Agent actions" onClose={onClose}>
      <h2>{row.program} · {row.place}</h2>
      <p class="mono">{row.origin ? row.address : `${row.machineName}/${row.address}`}</p>
      <button class="menu-item" disabled={!connected} onClick={act(() => (row.pinned ? session!.seen.unpin(row.address) : session!.seen.pin(row.address)))}>
        {row.pinned ? "Unpin" : "Pin"}
      </button>
      <button class="menu-item" disabled={!connected || row.turn <= 0} onClick={act(() => session!.seen.markUnread(row.address))}>
        Mark unread
      </button>
      <button class="menu-item" onClick={onClose}>Cancel</button>
    </Sheet>
  );
}
