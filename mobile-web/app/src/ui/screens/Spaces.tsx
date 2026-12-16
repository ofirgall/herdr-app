import { Fragment } from "preact";
import { useState } from "preact/hooks";
import { GROUP_ORDER, programOf, statusWord, type AgentRow, type Group, type MachineSession, type SpaceInfo } from "../../core";
import { Icon, MachineBanners, StatusMark } from "../components";
import { useSubscription } from "../hooks";
import { hrefOf, terminalHref } from "../route";
import { useServices } from "../services";

export const SPACES_PREF = "spaces.machine";

/** The most urgent group among a space's agents (needs-you first); "plain" with none. */
export function spaceGroup(space: SpaceInfo, rows: readonly AgentRow[]): Group | "plain" {
  const addrs = new Set(space.tabs.flatMap((t) => t.terminals));
  const groups = rows.filter((r) => addrs.has(r.address)).map((r) => r.group);
  return GROUP_ORDER.find((g) => groups.includes(g)) ?? "plain";
}

export function SpacesScreen() {
  const { machines, store } = useServices();
  useSubscription(machines);
  useSubscription(store);
  const sessions = machines.list();
  const pref = store.getPref(SPACES_PREF);
  const session = sessions.find((s) => s.config.id === pref) ?? sessions[0];

  return (
    <div class="screen with-tabs">
      <h1 class="screen-title">Spaces</h1>
      {!sessions.length ? (
        <div class="empty">
          <div class="big">No machines yet</div>
          <a class="btn primary" href={hrefOf({ name: "add-machine" })}>Add machine</a>
        </div>
      ) : (
        <>
          {sessions.length > 1 ? (
            <div class="chips" role="radiogroup" aria-label="Machine">
              {sessions.map((s) => (
                <button key={s.config.id} class={`chip ${s === session ? "on" : ""}`} role="radio" aria-checked={s === session} onClick={() => store.setPref(SPACES_PREF, s.config.id)}>
                  {s.config.name}
                </button>
              ))}
            </div>
          ) : null}
          <MachineBanners sessions={[session]} />
          <SpaceList session={session} key={session.config.id} />
        </>
      )}
    </div>
  );
}

function SpaceList({ session }: { session: MachineSession }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const { layout, terminals, rows } = session.state;
  if (!layout.spaces.length) {
    return (
      <div class="empty">
        <div class="big">No spaces on this machine yet</div>
        <div>Spaces made in Herdr on {session.config.name} show up here.</div>
      </div>
    );
  }
  // Spaces of the machines this core reaches come after its own, under their machine's name.
  const machineOf = (sp: SpaceInfo) => sp.machine ?? session.config.name;
  const several = new Set(layout.spaces.map(machineOf)).size > 1;
  return (
    <div>
      {layout.spaces.map((space, i) => {
        const head = several && (i === 0 || machineOf(layout.spaces[i - 1]!) !== machineOf(space))
          ? <div class="group-head space-machine"><span>{machineOf(space)}</span></div>
          : null;
        const id = space.id || String(i);
        const expanded = !!open[id];
        const g = spaceGroup(space, rows);
        return (
          <Fragment key={id}>
          {head}
          <section class="card space" data-machine={machineOf(space)}>
            <button class="space-head" aria-expanded={expanded} onClick={() => setOpen({ ...open, [id]: !expanded })}>
              {Icon.chevron()}
              <span class="name">
                {space.name || "Untitled space"}
                {space.folder ? <span class="folder">{space.folder}</span> : null}
              </span>
              <span class="meta">{space.tabs.length} {space.tabs.length === 1 ? "tab" : "tabs"}</span>
              <StatusMark group={g} />
            </button>
            {expanded
              ? space.tabs.map((tab, ti) => (
                  <div class="tab" key={tab.id || ti}>
                    <div class="tab-name">{tab.name || `Tab ${ti + 1}`}</div>
                    {!tab.terminals.length ? <div class="muted" style="font-size: 13px; padding: 8px 0">No terminals</div> : null}
                    {tab.terminals.map((address) => {
                      const rec = terminals.find((t) => t.address === address);
                      const row = rows.find((r) => r.address === address);
                      const label = row ? `${row.program || "agent"}${rec?.title ? ` · ${rec.title}` : ""}` : rec?.title || (rec ? programOf(rec) : "") || "terminal";
                      const word = rec ? statusWord(rec.status) : null;
                      return (
                        <a class="term-row" key={address} href={terminalHref(session.config.id, address)}>
                          <StatusMark group={row?.group ?? "plain"} />
                          <span class="label">{label}</span>
                          <span class="st">{rec ? word ?? "" : "ended"}</span>
                          <span class="addr">{address}</span>
                        </a>
                      );
                    })}
                  </div>
                ))
              : null}
          </section>
          </Fragment>
        );
      })}
    </div>
  );
}
