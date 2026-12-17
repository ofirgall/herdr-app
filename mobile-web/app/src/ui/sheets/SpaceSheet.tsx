import { isWatched } from "@herdr/agent-model/notify.js";
import { newPhoneGroupId } from "../../layout-overrides/types";
import { targetKey, type TabInfo } from "../../core";
import { classifyWebUrl } from "../../host/web";
import type { AgentNode } from "../../model/tree-types";
import { Copyable, Icon, Sheet, StatusMark } from "../components";
import { ago } from "../format";
import { useNow } from "../hooks";
import { usePhoneLayout } from "../phone-layout";
import { hrefOf, navigate, terminalHref, webHref } from "../route";
import { useAgentLinks } from "../open-agent";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { toast } from "../toasts";
import { useFeature } from "../use-host";
import { newAgentHref } from "../screens/NewAgent";
import { openNameSheet } from "./GroupSheet";
import { Pills, PrStrip, ProgramIcon, tabName, terminalProgram } from "./parts";
import { viaHost } from "./host-call";
import { openNewWorktreeSheet } from "./NewWorktreeSheet";
import { openOpenWorktreeSheet } from "./OpenWorktreeSheet";
import { openRemoveWorktreeSheet } from "./RemoveWorktreeSheet";
import { groupsOfMachine, useSpaceData } from "./space-data";

export interface SpaceSheetIds { machineId: string; spaceId: string }

const LIST_MAX = 6;
const folderName = (p: string) => p.split(/[/\\]/).filter(Boolean).pop() ?? p;

/** The space hover card of the desktop (ux-spec 4.2): facts first, then what can be done, on the phone. */
export function SpaceSheet({ machineId, spaceId }: SpaceSheetIds) {
  const links = useAgentLinks();
  const layout = usePhoneLayout();
  const now = useNow();
  const { session, space, node, where } = useSpaceData(machineId, spaceId);
  const gitHost = useFeature("git").available;
  const makeHost = useFeature("actions.new-space").available;
  const removeHost = useFeature("actions.worktree-remove").available;
  if (!session || !node) {
    return (
      <Sheet label="Space" onClose={closeSheet}>
        <h2>Space</h2>
        <p>This space is gone.</p>
      </Sheet>
    );
  }
  const scope = targetKey(machineId, node.machine);
  const machineName = node.machine ?? session.config.name;
  const agents = node.rows.filter((r): r is AgentNode => r.kind === "agent");
  const folded = !!where.node?.folded;
  const watching = (space?.tabs ?? []).flatMap((t) => t.terminals).filter((a) => isWatched(session.state.terminals.find((r) => r.address === a)?.labels)).length;
  const groupName = where.group && !where.group.ungrouped ? where.group.name : undefined;
  const parentName = where.parent?.name;
  const connected = session.state.status.kind === "connected";
  // Worktree entries: a git folder on a computer whose host makes spaces; Remove only when the host lists it (none does yet).
  const worktrees = viaHost(session) && connected && gitHost && makeHost && node.branch !== undefined;
  const removable = viaHost(session) && connected && removeHost && node.worktree;

  // Every tab, with the program of its first terminal; the tab the computer has focused (through its focused agent) is marked.
  const focusedAddrs = new Set(agents.filter((a) => a.focused).map((a) => a.address));
  const tabEntry = (tab: TabInfo, number: number) => {
    const progs = [...new Set(tab.terminals.map((a) => terminalProgram(session, a)).filter(Boolean))];
    const first = tab.terminals[0];
    const rec = first ? session.state.terminals.find((t) => t.address === first) : undefined;
    const cwd = rec?.foreground?.cwd ?? rec?.cwd ?? "";
    const href = first ? terminalHref(machineId, first) : tab.webs?.[0] ? webHref(machineId, tab.webs[0].id) : hrefOf({ name: "space", machineId, spaceId });
    const webs = (tab.webs ?? []).map((w) => classifyWebUrl(w.url).label);
    return {
      key: tab.id || String(number), number, name: tabName(session, tab), program: progs[0] ?? (webs.length ? "web" : "terminal"),
      other: [...progs.slice(1), ...webs].join(" · "), folder: cwd ? folderName(cwd) : "", href,
      focused: tab.terminals.some((a) => focusedAddrs.has(a)),
    };
  };
  const tabs = (space?.tabs ?? []).map((tab, i) => tabEntry(tab, i + 1));

  const go = (hash: string) => { closeAllSheets(); navigate(hash); };
  const minimized = where.minimized;
  const toggleMinimized = () => {
    layout.add(scope, { kind: minimized ? "restore" : "minimize", target: node.id, of: "space" });
    closeAllSheets();
    toast(minimized ? `Restored ${node.name} on this phone` : `Minimized ${node.name} on this phone`);
  };

  return (
    <Sheet label="Space" onClose={closeSheet}>
      <div class="sp-head">
        <span class={`sp-tile ${node.worktree ? "wt" : ""}`} aria-hidden="true">{node.worktree ? Icon.pr() : (node.name || "?").slice(0, 1).toUpperCase()}</span>
        <div class="sp-head-text">
          <h2><Copyable value={node.name} label={node.name || "Untitled space"} /></h2>
          <div class="sp-note">
            {parentName ? <span>worktree of {parentName}</span> : null}
            {groupName ? <span>{groupName}</span> : null}
          </div>
        </div>
      </div>
      <Pills counts={node.summary.counts} watching={watching} />

      {folded && agents.length ? (
        <section class="sp-block" aria-label="Agents">
          <h3>Agents · {agents.length}</h3>
          {agents.slice(0, LIST_MAX).map((a) => (
            <a class={`sp-line ${a.focused ? "focused" : ""}`} key={a.address} href={links.href(machineId, a.address)} onClick={closeAllSheets}>
              <StatusMark group={a.group} seed={a.address} />
              <span class="sp-main"><b>{a.name}</b><span class="sp-detail">{a.detail}</span></span>
              <span class="sp-age">{ago(a.since, now)}</span>
            </a>
          ))}
          {agents.length > LIST_MAX ? <div class="sp-more">+{agents.length - LIST_MAX} more</div> : null}
        </section>
      ) : null}

      {node.pr ? <section class="sp-block" aria-label="Pull request"><h3>Pull request</h3><PrStrip pr={node.pr} session={session} big /></section> : null}

      {tabs.length ? (
        <section class="sp-block" aria-label="Tabs">
          <h3>Tabs · {tabs.length}</h3>
          {tabs.slice(0, LIST_MAX).map((t) => (
            <a class={`sp-line${t.focused ? " focused" : ""}`} key={t.key} href={t.href} onClick={closeAllSheets} aria-current={t.focused ? "true" : undefined}>
              <span class="sp-num">{t.number}</span>
              <ProgramIcon program={t.program} />
              <span class="sp-main"><b>{t.name}</b><span class="sp-detail">{[t.other, t.folder].filter(Boolean).join(" · ")}</span></span>
              {t.focused ? <span class="sp-focus" role="img" aria-label="focused" /> : null}
            </a>
          ))}
          {tabs.length > LIST_MAX ? <a class="sp-more" href={hrefOf({ name: "space", machineId, spaceId })} onClick={closeAllSheets}>+{tabs.length - LIST_MAX} more</a> : null}
        </section>
      ) : null}

      {node.links && Object.keys(node.links).length ? (
        <section class="sp-block" aria-label="Links">
          <h3>Links</h3>
          <div class="sp-links">
            {Object.entries(node.links).map(([k, url]) => <a key={k} class="sp-link" href={url} target="_blank" rel="noopener noreferrer">{k}</a>)}
          </div>
        </section>
      ) : null}

      <section class="sp-block sp-where" aria-label="Where">
        {node.branch ? <div class="sp-row"><span class="sp-k">branch</span><Copyable value={node.branch} label={`${node.branch}${node.ahead ? ` ↑${node.ahead}` : ""}${node.behind ? ` ↓${node.behind}` : ""}`} /></div> : null}
        {node.folder ? <div class="sp-row"><span class="sp-k">folder</span><Copyable value={node.folder} label={node.folder} /></div> : null}
        <div class="sp-row"><span class="sp-k">machine</span><Copyable value={machineName} label={machineName} /></div>
      </section>

      <div class="sp-actions">
        <button class="btn primary block" disabled={!connected} onClick={() => go(newAgentHref(scope, space?.id ?? spaceId))}>New agent</button>
        {worktrees ? <button class="menu-item" onClick={() => openNewWorktreeSheet({ machineId, spaceId })}>New worktree</button> : null}
        {worktrees ? <button class="menu-item" onClick={() => openOpenWorktreeSheet({ machineId, spaceId })}>Open worktree</button> : null}
        {removable ? <button class="menu-item danger" onClick={() => openRemoveWorktreeSheet({ machineId, spaceId })}>Remove worktree</button> : null}
        {/* Rename and Close: only when the host reports it can carry them out; none does yet, so they are not drawn. */}
        <button class="menu-item" onClick={() => go("#/arrange")}>Arrange on this phone</button>
        <button class="menu-item" onClick={toggleMinimized}>{minimized ? "Restore" : "Minimize on this phone"}</button>
        <button class="menu-item" onClick={() => openSheet(<MoveToGroupSheet machineId={machineId} spaceId={spaceId} />)}>Move to group{groupName ? ` · ${groupName}` : ""} {Icon.chevron()}</button>
      </div>
    </Sheet>
  );
}

/** Pick a group for the space's family: phone groups and the computer's, Ungrouped, or a new group. Phone only. */
export function MoveToGroupSheet({ machineId, spaceId }: SpaceSheetIds) {
  const layout = usePhoneLayout();
  const { node, where } = useSpaceData(machineId, spaceId);
  if (!node) return null;
  const scope = targetKey(machineId, node.machine);
  const root = where.root ?? where.node ?? node;
  const groups = groupsOfMachine(where.machine);
  const current = where.group && !where.group.ungrouped ? where.group.id : null;
  const done = (name: string) => { closeAllSheets(); toast(`Moved ${root.name} to ${name} on this phone`); };
  const pick = (id: string | null, name: string) => { layout.add(scope, { kind: "setGroup", space: root.id, group: id }); done(name); };
  const make = (name: string) => {
    const id = newPhoneGroupId();
    layout.add(scope, { kind: "newGroup", id, name, after: groups.filter((g) => !g.minimized).at(-1)?.id ?? null });
    layout.add(scope, { kind: "setGroup", space: root.id, group: id });
    done(name);
  };
  return (
    <Sheet label="Move to group" onClose={closeSheet}>
      <h2>Move {root.name} to</h2>
      <p>Only on this phone. The computer's groups stay as they are.</p>
      {groups.map((g) => (
        <button class="menu-item" key={g.key} onClick={() => pick(g.id, g.name)} aria-current={current === g.id ? "true" : undefined}>
          {g.name}{current === g.id ? <span class="sp-check">{Icon.check()}</span> : null}
        </button>
      ))}
      <button class="menu-item" onClick={() => pick(null, "Ungrouped")} aria-current={current === null ? "true" : undefined}>
        Ungrouped{current === null ? <span class="sp-check">{Icon.check()}</span> : null}
      </button>
      <button class="menu-item" onClick={() => openNameSheet({ title: "New group", action: "OK", onSubmit: make })}>New group…</button>
    </Sheet>
  );
}

export function openSpaceSheet(ids: SpaceSheetIds): void {
  openSheet(<SpaceSheet {...ids} />);
}
