import { Fragment } from "preact";
import { useState } from "preact/hooks";
import { GROUP_ORDER, programOf, statusWord, type AgentRow, type Group, type MachineSession, type SpaceInfo, type WebBlock } from "../../core";
import type { WebStatus } from "../../host/api";
import { classifyWebUrl, webBlocked } from "../../host/web";
import { Icon, MachineBanners, StatusMark } from "../components";
import { useSubscription } from "../hooks";
import { hrefOf, terminalHref, webHref } from "../route";
import { useServices } from "../services";
import { useWebStatus } from "../web";

export const SPACES_PREF = "spaces.machine";

/** The most urgent group among a space's agents (needs-you first); "plain" with none. */
export function spaceGroup(space: SpaceInfo, rows: readonly AgentRow[]): Group | "plain" {
  const addrs = new Set(space.tabs.flatMap((t) => t.terminals));
  const groups = rows.filter((r) => addrs.has(r.address)).map((r) => r.group);
  return GROUP_ORDER.find((g) => groups.includes(g)) ?? "plain";
}

export function SpacesScreen() {
  const services = useServices();
  const { machines, store } = services;
  const web = useWebStatus(services);
  useSubscription(machines);
  useSubscription(store);
  const sessions = machines.list();
  const pref = store.getPref(SPACES_PREF);
  const session = sessions.find((s) => s.config.id === pref) ?? sessions[0];
  const [query, setQuery] = useState("");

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
          <input class="find" type="search" placeholder="Find a space, tab or terminal" aria-label="Find in spaces"
            autocapitalize="off" autocorrect="off" spellcheck={false} value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
          <SpaceList session={session} web={web} query={query} key={session.config.id} />
        </>
      )}
    </div>
  );
}

/** Every word of the query appears somewhere in `text` (case ignored). */
export function matches(words: string[], ...text: (string | undefined)[]): boolean {
  const hay = text.filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

function SpaceList({ session, web, query = "" }: { session: MachineSession; web: WebStatus | null; query?: string }) {
  const { host } = useServices();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // Pages on localhost need the host's web origin; other pages don't.
  const blocked = webBlocked(session.config, host.pairing, web);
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
  const termLabel = (address: string) => {
    const rec = terminals.find((t) => t.address === address);
    const row = rows.find((r) => r.address === address);
    return row ? `${row.program || "agent"}${rec?.title ? ` · ${rec.title}` : ""}` : rec?.title || (rec ? programOf(rec) : "") || "terminal";
  };
  // Find: a space whose name, folder or machine matches shows whole; otherwise only its tabs, terminals
  // and web panes that match (a matching tab name keeps the whole tab). Matching spaces open by themselves.
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = layout.spaces.map((space) => {
    if (!words.length || matches(words, space.name, space.folder, machineOf(space))) return space;
    const tabs = space.tabs.flatMap((tab) => {
      if (matches(words, tab.name)) return [tab];
      const ts = tab.terminals.filter((a) => matches(words, termLabel(a), a));
      const ws = (tab.webs ?? []).filter((w) => matches(words, w.url, classifyWebUrl(w.url).label));
      return ts.length || ws.length ? [{ ...tab, terminals: ts, webs: ws.length ? ws : undefined }] : [];
    });
    return tabs.length ? { ...space, tabs } : null;
  });
  const list = shown.filter((sp): sp is SpaceInfo => !!sp);
  if (!list.length) return <div class="empty"><div class="big">Nothing matches “{query.trim()}”</div></div>;
  return (
    <div>
      {list.map((space, i) => {
        const head = several && (i === 0 || machineOf(list[i - 1]!) !== machineOf(space))
          ? <div class="group-head space-machine"><span>{machineOf(space)}</span></div>
          : null;
        const id = space.id || String(i);
        const expanded = words.length > 0 || !!open[id];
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
                    {!tab.terminals.length && !tab.webs?.length ? <div class="muted" style="font-size: 13px; padding: 8px 0">No terminals</div> : null}
                    {tab.terminals.map((address) => {
                      const rec = terminals.find((t) => t.address === address);
                      const row = rows.find((r) => r.address === address);
                      const label = termLabel(address);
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
                    {(tab.webs ?? []).map((w) => (
                      <WebRow key={`${w.id}\0${w.url}`} web={w} machine={space.machine} href={webHref(session.config.id, w.id)} blocked={blocked} />
                    ))}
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

/** A web pane in a tab: globe, `host:port` (or the file's name), the machine of another machine's space. */
function WebRow({ web, machine, href, blocked }: { web: WebBlock; machine?: string; href: string; blocked: string | null }) {
  const target = classifyWebUrl(web.url);
  const note = target.kind === "proxy" ? blocked : null;
  const body = (
    <>
      <span class="web-icon">{Icon.globe()}</span>
      <span class="label">
        {target.label}
        {note ? <span class="web-note">{note}</span> : null}
      </span>
      {machine ? <span class="addr">{machine}</span> : null}
    </>
  );
  return note
    ? <div class="term-row web-row off" aria-disabled="true" title={web.url}>{body}</div>
    : <a class="term-row web-row" href={href} title={web.url}>{body}</a>;
}
