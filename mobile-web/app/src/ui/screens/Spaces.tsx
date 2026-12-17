/** The Spaces tree (ux-spec 2.1): machines > groups > spaces > worktrees > agents. Reads only. */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { machineLabel } from "../machine-status";
import type { MachineNode, PendingNode, SpaceNode, Tree, TreeNode } from "../../model/tree-types";
import { Icon, MachineBanners, Sheet } from "../components";
import { ago } from "../format";
import { longPress, useNow, useSubscription } from "../hooks";
import { GroupHeader, MoreRow, SpaceCard, type TreeCtx } from "../rows/SpaceCard";
import { StatusCounts } from "../rows/Tokens";
import { hrefOf, navigate } from "../route";
import { useServices } from "../services";
import { closeSheet, openSheet } from "../sheets";
import { openMachineSheet } from "../sheets/MachineSheet";
import { flashTarget, locateAgent } from "../tree-locate";
import { gitSource } from "../git";
import { openResetSheet } from "../sheets/ResetSheet";
import { useTree } from "../use-tree";

export const FOLDS_PREF = "spaces.folds";
export const LINES_ALL_PREF = "spaces.lines.all";
export const LINES_OPEN_PREF = "spaces.lines.open";

const parse = (raw: string | undefined): Record<string, true> => {
  try { const v = JSON.parse(raw || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
};

export interface SpacesScreenProps {
  /** A tree rooted at one worktree space (`#/spaces/<machine>/<space>`): it is the card at depth 0. */
  root?: { machineId: string; spaceId: string };
  /** Scroll to and flash this agent ("Show in Spaces"). */
  focus?: { machineId: string; address: string };
}

/** A tap on a worktree "nested deeper" row, a minimized item: the keys of every fold-able node in a tree. */
function foldable(tree: Tree): string[] {
  const keys: string[] = [];
  const space = (s: SpaceNode | PendingNode) => {
    if (s.summary.agents > 0) keys.push(s.key);
    for (const c of s.children) if (c.kind === "space" || c.kind === "pending") space(c);
  };
  for (const m of tree.machines) {
    keys.push(m.key);
    for (const c of m.children) {
      if (c.kind === "group") { if (!c.ungrouped) keys.push(c.key); c.children.forEach((s) => { if (s.kind !== "more") space(s); }); }
      else if (c.kind !== "more") space(c);
    }
  }
  if (tree.rooted) space(tree.rooted);
  return keys;
}

function useOnline(): { online: boolean; since: number } {
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  const last = useRef(Date.now());
  if (online) last.current = Date.now();
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  return { online, since: last.current };
}

export function SpacesScreen({ root, focus }: SpacesScreenProps = {}) {
  const { machines, store } = useServices();
  useSubscription(machines);
  useSubscription(store);
  const now = useNow();
  const net = useOnline();
  const sessions = machines.list();
  const foldsRaw = store.getPref(FOLDS_PREF);
  const folds = useMemo(() => parse(foldsRaw), [foldsRaw]);
  const openRaw = store.getPref(LINES_OPEN_PREF);
  const linesOpen = useMemo(() => parse(openRaw), [openRaw]);
  const showAll = store.getPref(LINES_ALL_PREF) === "1";
  const sources = sessions;
  const rootId = root?.spaceId;
  const git = gitSource.value;
  const tree = useTree(sources, { layout: store.layout, git, folds, ...(rootId ? { root: rootId } : {}) });
  // The same tree with nothing folded, only while an agent is to be shown.
  const full = useTree(focus ? sources : [], { layout: store.layout, git, ...(rootId ? { root: rootId } : {}) });
  const holder = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState<{ agent?: string; key?: string }>({});
  const [openDown, setOpenDown] = useState<Record<string, boolean>>({});
  const seen = useRef(new Map<string, number>());

  const setFolds = (next: Record<string, true>) => store.setPref(FOLDS_PREF, Object.keys(next).length ? JSON.stringify(next) : undefined);
  const toggleFold = (key: string) => {
    const next = { ...folds };
    if (next[key]) delete next[key]; else next[key] = true;
    setFolds(next);
  };

  const handled = useRef("");
  useEffect(() => {
    if (!focus) return undefined;
    const id = `${focus.machineId}/${focus.address}`;
    if (handled.current === id) return undefined;
    const found = locateAgent(full, focus.machineId, focus.address);
    if (!found) return undefined;
    // Unfold the card holding it, not the group or anything above (design: Show in Spaces).
    if (folds[found.space.key]) {
      const next = { ...folds };
      delete next[found.space.key];
      setFolds(next);
      return undefined;
    }
    handled.current = id;
    const target = flashTarget(tree, found, focus.machineId, focus.address);
    setFlash(target);
    const t1 = setTimeout(() => {
      const [attr, val] = target.agent ? ["data-agent-key", target.agent] : target.key ? ["data-key", target.key] : ["", ""];
      const el = attr ? [...(holder.current?.querySelectorAll(`[${attr}]`) ?? [])].find((e) => e.getAttribute(attr) === val) : null;
      (el as HTMLElement | null)?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    }, 0);
    const t2 = setTimeout(() => setFlash({}), 1600);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [focus?.machineId, focus?.address, tree, full]);

  const ctx: TreeCtx = {
    now,
    writable: (machineId) => machines.get(machineId)?.state.status.kind === "connected",
    toggleFold,
    linesOpen: (key) => showAll || !!linesOpen[key],
    toggleLines: (key) => {
      const next = { ...linesOpen };
      if (next[key]) delete next[key]; else next[key] = true;
      store.setPref(LINES_OPEN_PREF, Object.keys(next).length ? JSON.stringify(next) : undefined);
    },
    ...(flash.agent ? { flash: flash.agent } : {}),
    ...(flash.key ? { flashKey: flash.key } : {}),
  };

  const menu = () => openSheet(<SpacesMenu keys={foldable(tree)} changes={tree.phoneChanges} />);
  const s = tree.summary;
  const subtitle = (
    <div class="subtitle">
      {s.agents ? `${s.agents} ${s.agents === 1 ? "agent" : "agents"}` : "No agents"}
      {s.blocked ? <> · <span class="blocked-count">{s.blocked} blocked</span></> : null}
    </div>
  );

  if (!sessions.length) {
    return (
      <div class="screen with-tabs">
        <h1 class="screen-title">Spaces</h1>
        <div class="empty">
          <div class="big">No machines yet</div>
          <a class="btn primary" href={hrefOf({ name: "add-machine" })}>Add machine</a>
        </div>
      </div>
    );
  }

  const rooted = tree.rooted;
  return (
    <div class={`screen ${root ? "" : "with-tabs"} spaces-screen`} ref={holder}>
      {root ? (
        <div class="topbar tree-top">
          <button class="back" aria-label="Back" onClick={() => history.back()}>{Icon.back()}</button>
          <h1>{rooted?.name ?? "Worktrees"}</h1>
          <span class="spacer" />
        </div>
      ) : (
        <div class="spaces-head">
          <h1 class="screen-title">Spaces</h1>
          <div class="sub-row">
            {subtitle}
            {tree.phoneChanges > 0 ? (
              <button class="phone-pill" data-testid="phone-layout-pill" onClick={openResetSheet}>Phone layout · <b>Reset</b></button>
            ) : null}
            <button class="menu-btn" aria-label="Spaces menu" onClick={menu}>{Icon.more()}</button>
          </div>
        </div>
      )}
      {!net.online ? (
        <div class="banner offline">No connection. Showing what was last seen at {new Date(net.since).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</div>
      ) : null}
      {root ? (
        rooted ? <SpaceCard node={rooted} ctx={ctx} /> : <div class="empty"><div class="big">This space is gone</div><button class="btn" onClick={() => history.back()}>Back</button></div>
      ) : (
        <>
          {tree.pinned?.length ? (
            <section class="pinned-sec" aria-label="Pinned on this phone" data-testid="pinned-section">
              <div class="sec-title">{Icon.pin(true)}Pinned on this phone</div>
              {tree.pinned.map((n) => <SpaceCard key={n.key} node={n} ctx={ctx} />)}
            </section>
          ) : null}
          {tree.machines.map((m) => (
          <MachineSection key={m.key} m={m} ctx={ctx} seen={seen.current} now={now}
            open={!!openDown[m.key]} onOpen={() => setOpenDown({ ...openDown, [m.key]: !openDown[m.key] })} />
          ))}
        </>
      )}
    </div>
  );
}

function MachineSection({ m, ctx, seen, now, open, onOpen }: { m: MachineNode; ctx: TreeCtx; seen: Map<string, number>; now: number; open: boolean; onOpen: () => void }) {
  const { machines, problems } = useServices();
  const reconnecting = !m.connected && m.connection === "connecting";
  const down = !m.connected && !reconnecting;
  if (m.connected) seen.set(m.key, now);
  const press = longPress(() => openMachineSheet({ machineId: m.machineId }));
  const session = machines.get(m.machineId);
  const reason = m.reason || (session && machineLabel(session.state.status, session.state.version, problems.value[m.machineId]).text) || m.connection;
  const showRows = !m.folded && (!down || open);
  const writable = m.connected;
  const onHead = () => { if (press.consumed()) return; if (down) onOpen(); else ctx.toggleFold(m.key); };
  const when = seen.get(m.key);
  return (
    <section class="msec" data-machine={m.name} data-key={m.key}>
      <div class="mhead" role="button" tabIndex={0} aria-expanded={showRows} onClick={onHead} onKeyDown={(e) => { if (e.key === "Enter") onHead(); }}
        onPointerDown={press.onPointerDown} onPointerUp={press.onPointerUp} onPointerLeave={press.onPointerLeave} onPointerCancel={press.onPointerCancel} onContextMenu={press.onContextMenu}>
        {m.machine ? Icon.server() : Icon.monitor()}
        <span class="mname">{m.name}</span>
        {m.via ? <span class="via">through {m.via}</span> : null}
        {down ? <span class="mreason">{reason}</span> : null}
        <span class="grow" />
        {!showRows ? <StatusCounts counts={m.summary.counts} /> : null}
        {down ? <button class="btn retry" onClick={(e) => { e.stopPropagation(); session?.retry(); }}>Retry</button> : null}
        <button class="plus-btn" aria-label={`New space on ${m.name}`} disabled={!writable} onClick={(e) => { e.stopPropagation(); navigate({ name: "new-space", machineId: m.machineId, ...(m.machine ? { on: m.machine } : {}) }); }}>{Icon.plus()}</button>
        <span class={`gchev ${showRows ? "open" : ""}`}>{Icon.chevron()}</span>
      </div>
      {reconnecting ? (
        <div class="banner reconnecting">
          <span class="dot busy" />
          <span><strong>{m.name}</strong> · reconnecting… showing what it had{when ? ` ${ago(when, now) || "0s"} ago` : ""}</span>
        </div>
      ) : null}
      {showRows ? (
        <div class={!m.connected ? "dim" : ""}>
          {m.empty ? (
            <div class="no-spaces">
              <div>No spaces on this machine yet</div>
              <button class="btn" disabled={!writable} onClick={() => navigate({ name: "new-space", machineId: m.machineId, ...(m.machine ? { on: m.machine } : {}) })}>New space there</button>
            </div>
          ) : m.children.map((c) => <MachineChild key={c.key} node={c} machineId={m.machineId} on={m.machine} ctx={ctx} />)}
        </div>
      ) : null}
    </section>
  );
}

function MachineChild({ node, machineId, on, ctx }: { node: TreeNode; machineId: string; on?: string | null; ctx: TreeCtx }) {
  switch (node.kind) {
    case "group":
      return (
        <div class="group" data-key={node.key}>
          <GroupHeader node={node} machineId={machineId} on={on} ctx={ctx} />
          {node.folded ? null : node.children.map((c) => <MachineChild key={c.key} node={c} machineId={machineId} on={on} ctx={ctx} />)}
        </div>
      );
    case "space":
    case "pending": return <SpaceCard node={node} ctx={ctx} />;
    case "more": return <MoreRow node={node} machineId={machineId} on={on} />;
    default: return null;
  }
}

/** The Spaces `⋯` menu. */
function SpacesMenu({ keys, changes }: { keys: string[]; changes: number }) {
  const { store } = useServices();
  useSubscription(store);
  const all = store.getPref(LINES_ALL_PREF) === "1";
  const done = (f: () => void) => () => { f(); closeSheet(); };
  return (
    <Sheet label="Spaces menu" onClose={closeSheet}>
      <button class="menu-item" onClick={done(() => navigate({ name: "arrange" }))}>Arrange</button>
      <button class="menu-item" onClick={() => { closeSheet(); openResetSheet(); }}>Reset to PC layout{changes ? ` · ${changes}` : ""}</button>
      <button class="menu-item" onClick={done(() => store.setPref(FOLDS_PREF, JSON.stringify(Object.fromEntries(keys.map((k) => [k, true])))))}>Fold all</button>
      <button class="menu-item" onClick={done(() => store.setPref(FOLDS_PREF, undefined))}>Unfold all</button>
      <button class="menu-item" role="switch" aria-checked={all} onClick={done(() => store.setPref(LINES_ALL_PREF, all ? undefined : "1"))}>
        Show subagents and shells: {all ? "on" : "off"}
      </button>
    </Sheet>
  );
}
