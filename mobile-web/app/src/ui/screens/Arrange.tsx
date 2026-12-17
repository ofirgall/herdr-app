import { useRef, useState } from "preact/hooks";
import { newPhoneGroupId } from "../../layout-overrides/types";
import { describeOp } from "../../layout-overrides/describe";
import { renameGroup, setMinimized, setPinned, setSpaceGroup } from "../../layout-overrides/edit";
import { namesOf } from "../../layout-overrides/names";
import { arrangeRows, dropOps, type ArrangeRow, type GroupRow, type SpaceRow } from "../../model/arrange";
import type { Folds, Overrides } from "../../model/tree-types";
import { Icon, Sheet } from "../components";
import { useSubscription } from "../hooks";
import { hrefOf } from "../route";
import { useServices } from "../services";
import { closeSheet, openSheet } from "../sheets";
import { openResetSheet } from "../sheets/ResetSheet";
import { useTree } from "../use-tree";

/** The preference that remembers the banner was read. */
export const ARRANGE_BANNER_PREF = "arrange.banner";

const NO_FOLDS: Folds = {};
const NO_OVERRIDES: Overrides = {};

const Grip = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20" fill="currentColor">
    {[8, 12, 16].flatMap((y) => [9, 15].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.4" />))}
  </svg>
);
const Eye = ({ off }: { off: boolean }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />{off ? <path d="M4 4l16 16" /> : null}
  </svg>
);

type PointerEv = PointerEvent & { currentTarget: HTMLElement };

interface Dragging { key: string; over?: { key: string; lower: boolean } }

export function ArrangeScreen() {
  const { machines, store } = useServices();
  useSubscription(machines);
  useSubscription(store);
  const sessions = machines.list();
  // Every space and group once, where it is ordered: no folding, no "+N more", pinned ones in place.
  const tree = useTree(sessions, { layout: store.layout, flat: true, folds: NO_FOLDS });
  const base = useTree(sessions, { overrides: NO_OVERRIDES, flat: true, folds: NO_FOLDS });
  const layout = store.layout;
  const rows = arrangeRows(tree, base, Object.fromEntries(layout.scopes().map((s) => [s, layout.ops(s)])));
  const [drag, setDrag] = useState<Dragging | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const total = layout.total();
  const all = sessions.flatMap((s) => [...layout.scopes().filter((sc) => sc === s.config.id || sc.startsWith(`${s.config.id}>`))].map((scope) => ({ s, scope })));
  const summary = all.flatMap(({ s, scope }) => {
    const names = namesOf(s.state.layout, s.state.meta[""], layout.ops(scope));
    return layout.ops(scope).map((o) => describeOp(o, names));
  });

  const overAt = (y: number): { key: string; lower: boolean } | undefined => {
    const els = [...(list.current?.querySelectorAll<HTMLElement>("[data-row-key]") ?? [])];
    let best: { el: HTMLElement; d: number } | undefined;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (!best || d < best.d) best = { el, d };
      if (d === 0) break;
    }
    if (!best) return undefined;
    const r = best.el.getBoundingClientRect();
    return { key: best.el.dataset.rowKey!, lower: y > r.top + r.height / 2 };
  };

  const startDrag = (key: string) => (e: PointerEv) => {
    e.preventDefault();
    try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* not capturable: moves still reach the grip while it is under the finger */ }
    setDrag({ key });
  };
  const moveDrag = (e: PointerEv) => {
    if (drag) setDrag({ key: drag.key, over: overAt(e.clientY) });
  };
  const endDrag = (e: PointerEv) => {
    const d = drag;
    setDrag(null);
    const over = d && (overAt(e.clientY) ?? d.over);
    if (!d || !over) return;
    const drop = dropOps(rows, d.key, over.key, over.lower);
    if (!drop) return;
    for (const op of drop.ops) {
      if (op.kind === "setGroup") {
        const row = rows.find((r) => r.kind === "space" && r.scope === drop.scope && r.id === op.space) as SpaceRow;
        setSpaceGroup(layout, drop.scope, op.space, op.group, row.baseGroup);
      } else {
        layout.add(drop.scope, op);
      }
    }
  };
  const gripProps = (key: string) => ({ onPointerDown: startDrag(key), onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: () => setDrag(null) });

  const sections = rows.filter((r) => r.kind === "machine");
  const bannerSeen = store.getPref(ARRANGE_BANNER_PREF) === "1";

  return (
    <div class="screen arrange">
      <div class="topbar">
        <a class="back" href={hrefOf({ name: "spaces" })} aria-label="Back">{Icon.back()}</a>
        <h1>Phone layout</h1>
        <a class="btn small primary" href={hrefOf({ name: "spaces" })}>Done</a>
      </div>
      {!bannerSeen ? (
        <div class="note arrange-banner" role="status">
          <span>Changes here stay on this phone. Your computer's sidebar does not change.</span>
          <button class="btn small" onClick={() => store.setPref(ARRANGE_BANNER_PREF, "1")}>Got it</button>
        </div>
      ) : null}
      {!sections.length ? (
        <div class="empty"><div class="big">No machines yet</div></div>
      ) : (
        <div class="arrange-list" ref={list}>
          {rows.map((r) => (
            <Row key={r.key} row={r} drag={drag} grip={gripProps(r.key)} layout={layout} />
          ))}
        </div>
      )}
      <div class="arrange-foot">
        <button class="btn block" disabled={!sections.length} onClick={() => openNewGroup(rows)}>New group on this phone</button>
        <button class="btn block" disabled={!total} onClick={() => openResetSheet()}>
          Reset to PC layout{total ? ` · ${total} ${total === 1 ? "change" : "changes"}` : ""}
        </button>
        {summary.length ? <p class="arrange-summary">{summary.join(" · ")}</p> : null}
      </div>
    </div>
  );

  function openNewGroup(all: ArrangeRow[]) {
    const machines = all.filter((r) => r.kind === "machine");
    openSheet(<NameSheet
      title="New group on this phone" submit="Add" machines={machines.map((m) => ({ scope: m.scope, name: m.name }))}
      onSubmit={(name, scope) => {
        const last = all.filter((r): r is GroupRow => r.kind === "group" && r.scope === scope && r.id !== null).at(-1);
        layout.add(scope, { kind: "newGroup", id: newPhoneGroupId(), name, after: last?.id ?? null });
      }}
    />);
  }
}

function Row({ row, drag, grip, layout }: { row: ArrangeRow; drag: Dragging | null; grip: Record<string, unknown>; layout: ReturnType<typeof useServices>["store"]["layout"] }) {
  const lifted = drag?.key === row.key;
  const over = drag?.over?.key === row.key && !lifted ? (drag.over!.lower ? "below" : "above") : "";
  if (row.kind === "machine") {
    return (
      <div class="arow machine" data-row-key={row.key}>
        <span class="name">{row.name}</span>{row.via ? <span class="muted"> through {row.via}</span> : null}
      </div>
    );
  }
  if (row.kind === "group") {
    return (
      <div class={`arow group ${lifted ? "lifted" : ""} ${over ? `over-${over}` : ""}`} data-row-key={row.key}>
        {row.id !== null ? <button class="grip" aria-label={`Move group ${row.name}`} {...grip}><Grip /></button> : <span class="grip-gap" />}
        <div class="arow-main">
          <span class="name">{row.name}</span>
          {row.phone ? <span class="phone-mark">phone</span> : null}
          <span class="muted"> {row.spaces === 0 ? "empty" : `${row.spaces} ${row.spaces === 1 ? "space" : "spaces"}`}{row.minimized ? " · hidden" : ""}</span>
        </div>
        {row.id !== null ? (
          <button class="icon-btn" aria-label={`Group ${row.name} options`} onClick={() => openSheet(<GroupActions row={row} layout={layout} />)}>{Icon.more()}</button>
        ) : null}
      </div>
    );
  }
  return (
    <div class={`arow space ${row.group !== null ? "in-group" : ""} ${lifted ? "lifted" : ""} ${over ? `over-${over}` : ""}`} data-row-key={row.key}>
      <button class="grip" aria-label={`Move ${row.name}`} {...grip}><Grip /></button>
      <div class="arow-main">
        <span class="name">{row.name}</span>
        {row.changed ? <span class="phone-mark" title="Changed on this phone">phone</span> : null}
        {row.worktrees ? <span class="muted"> +{row.worktrees} {row.worktrees === 1 ? "worktree" : "worktrees"}</span> : null}
        {row.note ? <div class="arow-note">{row.note}</div> : null}
      </div>
      <button class={`icon-btn pin ${row.pinned ? "on" : ""}`} aria-pressed={row.pinned} aria-label={`${row.pinned ? "Unpin" : "Pin"} ${row.name}`}
        onClick={() => setPinned(layout, row.scope, row.id, !row.pinned)}>{Icon.pin(row.pinned)}</button>
      <button class={`icon-btn ${row.minimized ? "on" : ""}`} aria-pressed={row.minimized} aria-label={`${row.minimized ? "Show" : "Hide"} ${row.name} on this phone`}
        onClick={() => setMinimized(layout, row.scope, row.id, "space", !row.minimized, row.onComputer)}><Eye off={row.minimized} /></button>
    </div>
  );
}

/** Rename, hide on this phone, delete: for a group as the phone shows it. */
function GroupActions({ row, layout }: { row: GroupRow; layout: ReturnType<typeof useServices>["store"]["layout"] }) {
  const id = row.id as string;
  return (
    <Sheet label={`Group ${row.name}`} onClose={closeSheet}>
      <h2>{row.name}</h2>
      {row.phone ? <p class="muted">This group exists on this phone only.</p> : null}
      <div class="sheet-actions">
        <button class="btn block" onClick={() => {
          closeSheet();
          openSheet(<NameSheet title="Rename group" submit="Rename" initial={row.name} onSubmit={(name) => renameGroup(layout, row.scope, id, name)} />);
        }}>Rename</button>
        <button class="btn block" onClick={() => { setMinimized(layout, row.scope, id, "group", !row.minimized, row.onComputer); closeSheet(); }}>
          {row.minimized ? "Show on this phone" : "Hide on this phone"}
        </button>
        <button class="btn danger block" onClick={() => {
          closeSheet();
          openSheet(<DeleteGroup row={row} layout={layout} />);
        }}>Delete group</button>
      </div>
    </Sheet>
  );
}

function DeleteGroup({ row, layout }: { row: GroupRow; layout: ReturnType<typeof useServices>["store"]["layout"] }) {
  return (
    <Sheet label="Delete group" onClose={closeSheet}>
      <h2>Delete group {row.name}?</h2>
      <p>{row.spaces ? `Its ${row.spaces} ${row.spaces === 1 ? "space goes" : "spaces go"} to Ungrouped on this phone.` : "It has no spaces."} Nothing is closed, and your computer's sidebar does not change.</p>
      <div class="actions">
        <button class="btn" onClick={closeSheet}>Cancel</button>
        <button class="btn danger" onClick={() => { layout.add(row.scope, { kind: "deleteGroup", group: row.id as string }); closeSheet(); }}>Delete</button>
      </div>
    </Sheet>
  );
}

/** A name field with [Cancel] [OK]; "Type a name." for an empty one. With several machines, a chip row picks the machine. */
function NameSheet({ title, submit, initial = "", machines, onSubmit }: {
  title: string; submit: string; initial?: string; machines?: { scope: string; name: string }[]; onSubmit(name: string, scope: string): void;
}) {
  const [name, setName] = useState(initial);
  const [scope, setScope] = useState(machines?.[0]?.scope ?? "");
  const [error, setError] = useState("");
  const go = () => {
    const clean = name.trim();
    if (!clean) { setError("Type a name."); return; }
    closeSheet();
    onSubmit(clean, scope);
  };
  return (
    <Sheet label={title} onClose={closeSheet}>
      <h2>{title}</h2>
      {machines && machines.length > 1 ? (
        <div class="chips" role="radiogroup" aria-label="Machine">
          {machines.map((m) => (
            <button key={m.scope} class={`chip ${m.scope === scope ? "on" : ""}`} role="radio" aria-checked={m.scope === scope} onClick={() => setScope(m.scope)}>{m.name}</button>
          ))}
        </div>
      ) : null}
      <input class="field" type="text" placeholder="group name" aria-label="Group name" autocapitalize="off" autocorrect="off" spellcheck={false} value={name}
        onInput={(e) => { setName((e.target as HTMLInputElement).value); setError(""); }}
        onKeyDown={(e) => { if (e.key === "Enter") go(); }} />
      {error ? <div class="error" role="alert">{error}</div> : null}
      <div class="actions">
        <button class="btn" onClick={closeSheet}>Cancel</button>
        <button class="btn primary" onClick={go}>{submit}</button>
      </div>
    </Sheet>
  );
}
