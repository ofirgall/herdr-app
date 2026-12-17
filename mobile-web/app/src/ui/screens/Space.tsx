import { useEffect } from "preact/hooks";
import { reviewProgress } from "@herdr/agent-model/status.js";
import { isWatched } from "@herdr/agent-model/notify.js";
import { Fragment } from "preact";
import { targetKey, type MachineSession, type TabInfo } from "../../core";
import { webBlocked } from "../../host/web";
import { Icon, MachineBanners, StatusMark } from "../components";
import { longPress } from "../hooks";
import { usePhoneLayout } from "../phone-layout";
import { WebRow } from "../rows/WebRow";
import { hrefOf, webHref } from "../route";
import { useAgentLinks } from "../open-agent";
import { useServices } from "../services";
import { useWebStatus } from "../web";
import { newAgentHref } from "./NewAgent";
import { openAgentSheet } from "../sheets/AgentSheet";
import { openSpaceSheet } from "../sheets/SpaceSheet";
import { openTabSheet } from "../sheets/TabSheet";
import { PrStrip, ProgramIcon, paneCount, tabGroup, tabName, terminalLabel, terminalProgram, terminalWord } from "../sheets/parts";
import { useSpaceData } from "../sheets/space-data";

/** One space: its tabs in order, each with its terminals and web panes (ux-spec 2.2). */
export function SpaceScreen({ machineId, spaceId }: { machineId: string; spaceId: string }) {
  const services = useServices();
  const web = useWebStatus(services);
  const layout = usePhoneLayout();
  const { session, space, node } = useSpaceData(machineId, spaceId);
  const nodeId = node?.id;
  const scope = targetKey(machineId, node?.machine);
  // Opening a phone-made space ends its "new" mark on this phone; nothing is written to the computer.
  useEffect(() => { if (nodeId) layout.markOpened(scope, nodeId); }, [nodeId, scope]);

  const machineName = node?.machine ?? session?.config.name ?? machineId;
  const back = (
    <a class="back" href={hrefOf({ name: "spaces" })} aria-label="Back">{Icon.back()}</a>
  );
  if (!session || !node) {
    const closed = session?.state.status.kind === "connected";
    return (
      <div class="screen">
        <div class="topbar">{back}<h1>Space</h1><span class="spacer" /></div>
        {session ? <MachineBanners sessions={[session]} /> : null}
        <div class="empty">
          <div class="big">{closed || !session ? `This space was closed on ${machineName}` : `Waiting for ${machineName}…`}</div>
          {closed || !session ? <a class="btn" href={hrefOf({ name: "spaces" })}>Back</a> : null}
        </div>
      </div>
    );
  }

  const blocked = webBlocked(session.config, services.host.pairing, web);
  const sub = [node.branch ? `${node.branch}${node.ahead ? ` ↑${node.ahead}` : ""}${node.behind ? ` ↓${node.behind}` : ""}` : "", machineName].filter(Boolean).join(" · ");
  const off = session.state.status.kind !== "connected";
  return (
    <div class="screen sp-screen">
      <div class="topbar">
        {back}
        <h1 class="sp-title"><span class="sp-name">{node.name || "Untitled space"}</span><span class="sp-sub">{sub}</span></h1>
        <a class="icon-btn" aria-label="New agent in this space" href={newAgentHref(targetKey(machineId, node.machine), spaceId)}>{Icon.plus()}</a>
        <button class="icon-btn" aria-label="Space options" onClick={() => openSpaceSheet({ machineId, spaceId })}>{Icon.more()}</button>
      </div>
      <MachineBanners sessions={[session]} />
      {node.pr ? <PrStrip pr={node.pr} session={session} big /> : null}
      <div class={off ? "sp-tabs stale" : "sp-tabs"}>
        {space?.tabs.map((tab, i) => (
          <TabBlock key={tab.id || i} session={session} machineId={machineId} spaceId={spaceId} tab={tab} number={i + 1} machine={space.machine} blocked={blocked} />
        ))}
        {node.pendingTabs.map((p) => (
          <section class="sp-tab pending" key={`pending:${p.id}`}>
            <div class="sp-tab-head"><span class="sp-num">+</span><span class="sp-tab-name">{p.name || "New tab"}</span><span class="sp-flag">waiting for the computer</span></div>
            {p.terminals.map((a) => <TerminalRow key={a} session={session} machineId={machineId} address={a} />)}
          </section>
        ))}
        {!space?.tabs.length && !node.pendingTabs.length ? (
          <div class="empty"><div>{node.kind === "pending" ? "Waiting for the computer to add this space." : "No tabs in this space."}</div></div>
        ) : null}
      </div>
    </div>
  );
}

function TabBlock({ session, machineId, spaceId, tab, number, machine, blocked }: {
  session: MachineSession; machineId: string; spaceId: string; tab: TabInfo; number: number; machine?: string; blocked: string | null;
}) {
  const { terminals } = session.state;
  const recs = tab.terminals.map((a) => terminals.find((t) => t.address === a));
  const review = recs.reduce((acc, r) => {
    const p = r && r.state === "live" ? reviewProgress(r.labels) : null;
    return p ? { left: acc.left + p.left, total: acc.total + p.total } : acc;
  }, { left: 0, total: 0 });
  const bell = recs.some((r) => r && isWatched(r.labels));
  const panes = paneCount(tab);
  const hiddenTerms = new Set(tab.hidden ?? []);
  const hidden = hiddenTerms.size + (tab.webs ?? []).filter((w) => w.hidden).length;
  const lp = longPress(() => openTabSheet({ machineId, spaceId, tabId: tab.id }));
  const group = tabGroup(session, tab);
  return (
    <section class="sp-tab" data-tab={tab.id}>
      <div class={`sp-tab-head ${group ?? ""}`} {...lp}>
        <span class="sp-num">{number}</span>
        {group ? <StatusMark group={group} seed={tab.id} /> : null}
        <span class="sp-tab-name">{tabName(session, tab)}</span>
        {review.total ? <span class="sp-review" aria-label={`${review.left} of ${review.total} files left to review`}>{Icon.review()}{review.left}/{review.total}</span> : null}
        {bell ? <span class="sp-bell" role="img" aria-label="watching a command">{Icon.bell()}</span> : null}
        {hidden ? <span class="sp-flag">{hidden} of {panes} panes hidden</span> : null}
        {tab.zoom ? <span class="sp-flag">zoomed</span> : null}
        <button class="icon-btn small" aria-label={`Tab ${number} options`} onClick={() => { if (!lp.consumed()) openTabSheet({ machineId, spaceId, tabId: tab.id }); }}>{Icon.more()}</button>
      </div>
      {!tab.terminals.length && !tab.webs?.length ? <div class="muted sp-none">empty</div> : null}
      {tab.terminals.map((a) => <TerminalRow key={a} session={session} machineId={machineId} address={a} hidden={hiddenTerms.has(a)} focused={tab.focusedTerminal === a} />)}
      {(tab.webs ?? []).map((w) => (
        <Fragment key={`${w.id}\0${w.url}`}>
          <div class={w.hidden ? "sp-dim" : undefined}>
            <WebRow web={w} machine={machine} href={webHref(machineId, w.id)} blocked={blocked} />
          </div>
        </Fragment>
      ))}
    </section>
  );
}

function TerminalRow({ session, machineId, address, hidden, focused }: { session: MachineSession; machineId: string; address: string; hidden?: boolean; focused?: boolean }) {
  const row = session.state.rows.find((r) => r.address === address);
  const links = useAgentLinks();
  const lp = longPress(() => openAgentSheet({ machineId, address, from: "space" }));
  return (
    <a class={`term-row ${hidden ? "sp-dim" : ""}`} href={links.href(machineId, address)} {...lp}
      onClick={(e) => { if (lp.consumed()) e.preventDefault(); }}>
      <StatusMark group={row?.group ?? "plain"} seed={address} />
      <ProgramIcon program={terminalProgram(session, address)} />
      <span class="label">{terminalLabel(session, address)}</span>
      {focused ? <span class="sp-focus" role="img" aria-label="focused pane" /> : null}
      <span class="st">{terminalWord(session, address)}</span>
      <span class="addr">{address}</span>
    </a>
  );
}
