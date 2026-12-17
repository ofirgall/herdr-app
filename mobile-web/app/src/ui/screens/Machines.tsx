import { useEffect, useRef, useState } from "preact/hooks";
import { remoteStateText, type MachineSession } from "../../core";
import type { RefreshResult } from "../../host/pairing";
import { Icon, Sheet } from "../components";
import { machineLabel } from "../machine-status";
import { useSubscription } from "../hooks";
import { hrefOf } from "../route";
import { useServices } from "../services";

/** Pull down at the top of the page past this many px to refresh. */
export const PULL_PX = 70;

/** Pull to refresh on touch screens: a downward drag that starts at the top of the page. */
function usePullToRefresh(onRefresh: () => void, enabled: boolean): number {
  const [pull, setPull] = useState(0);
  const start = useRef<number | null>(null);
  const cb = useRef(onRefresh);
  cb.current = onRefresh;
  useEffect(() => {
    if (!enabled) return;
    const down = (e: TouchEvent) => { start.current = window.scrollY <= 0 && e.touches.length === 1 ? e.touches[0]!.clientY : null; };
    const move = (e: TouchEvent) => { if (start.current !== null) setPull(Math.max(0, Math.min(120, e.touches[0]!.clientY - start.current))); };
    const up = () => {
      if (start.current === null) return;
      start.current = null;
      setPull((p) => { if (p >= PULL_PX) cb.current(); return 0; });
    };
    window.addEventListener("touchstart", down, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", up);
    window.addEventListener("touchcancel", up);
    return () => {
      window.removeEventListener("touchstart", down);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", up);
      window.removeEventListener("touchcancel", up);
    };
  }, [enabled]);
  return pull;
}

export function MachinesScreen() {
  const { machines, store, host } = useServices();
  useSubscription(machines);
  useSubscription(store);
  useSubscription(host.pairing);
  const sessions = machines.list();
  const rec = host.pairing.get();
  const [refreshing, setRefreshing] = useState(false);
  const [result, setResult] = useState<RefreshResult | null>(null);
  const refresh = async () => {
    if (refreshing || !host.pairing.paired) return;
    setRefreshing(true);
    setResult(null);
    try { setResult(await host.refresh()); } finally { setRefreshing(false); }
  };
  const pull = usePullToRefresh(() => void refresh(), !!rec);
  return (
    <div class="screen">
      <div class="topbar">
        <a class="back" href={hrefOf({ name: "agents" })} aria-label="Back">{Icon.back()}</a>
      </div>
      <div class="title-row">
        <h1 class="screen-title">Machines</h1>
        {rec ? (
          <button class={`icon-btn ${refreshing ? "spinning" : ""}`} aria-label={`Refresh from ${rec.computer}`} disabled={refreshing} onClick={() => void refresh()}>{Icon.refresh()}</button>
        ) : null}
        <a class="icon-btn" href={hrefOf({ name: "settings" })} aria-label="Settings">{Icon.gear()}</a>
      </div>
      {pull > 0 || refreshing ? (
        <div class="pull" style={{ height: refreshing ? 36 : Math.min(pull, PULL_PX) / 2 + 8 }} aria-live="polite">
          {refreshing ? `Refreshing from ${rec?.computer}…` : pull >= PULL_PX ? "Release to refresh" : "Pull to refresh"}
        </div>
      ) : null}
      {result && !result.ok ? <div class="error" role="alert" style="margin-bottom: 10px">{result.message}</div> : null}
      {result?.ok ? (
        <div class="note" role="status" style="margin-bottom: 10px">
          Up to date with {rec?.computer}{result.added ? ` · ${result.added} added` : ""}{result.removed ? ` · ${result.removed} removed` : ""}.
        </div>
      ) : null}
      {!sessions.length ? (
        <div class="empty">
          <div class="big">No machines yet</div>
          <div>Pair with the computer that runs Herdr, or add a machine that runs herdr-core by hand.</div>
          {!rec ? <a class="btn primary" href={hrefOf({ name: "pair" })}>Pair with your computer</a> : null}
        </div>
      ) : (
        sessions.map((s) => <MachineRow key={s.config.id} session={s} />)
      )}
      {rec?.excluded.length ? (
        <section class="excluded-card" aria-label="Not reachable from the phone">
          <div class="kicker">NOT REACHABLE FROM THE PHONE</div>
          {rec.excluded.map((x) => <div class="detail" key={x.name}><strong>{x.name}</strong> · {x.reason}</div>)}
        </section>
      ) : null}
      <a class="btn block" href={hrefOf({ name: "add-machine" })} style="margin-top: 6px">+ Add machine by hand</a>
    </div>
  );
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function MachineRow({ session }: { session: MachineSession }) {
  const { store, problems, clipboard, deviceKey } = useServices();
  const [forget, setForget] = useState(false);
  const [copied, setCopied] = useState(false);
  const { status, version } = session.state;
  const c = session.config;
  const label = machineLabel(status, version, problems.value[c.id]);
  const { text, tone } = label;
  const changed = label.hostKeyChanged;
  const own = session.state.rows.filter((r) => !r.origin);
  const blockedN = own.filter((r) => r.group === "needs-you").length;
  const spacesN = session.state.layout.spaces.filter((s) => !s.machine).length;
  const counts = `${plural(spacesN, "space")} · ${plural(own.length, "agent")}${blockedN ? ` · ${blockedN} blocked` : ""}`;
  const notAuthorized = !!label.keyNotAuthorized;
  const copyKey = async () => {
    const key = await deviceKey();
    await clipboard.writeText(key.publicKeyLine);
    setCopied(true);
  };
  return (
    <section class="card machine" aria-label={c.name}>
      <div class="machine-head">
        <span class={`dot ${tone}`} />
        <div class="body">
          <div class="name">{c.name}{c.source === "host" ? <span class="from">{c.name === c.hostComputer ? "Your computer" : `From ${c.hostComputer ?? "your computer"}`}</span> : null}</div>
          <div class={`status ${tone === "bad" || tone === "err" ? "bad" : ""}`}>{text}</div>
          <div class="detail">{c.user}@{c.host}{c.port !== 22 ? `:${c.port}` : ""}</div>
          <div class="detail counts">{counts}</div>
          {c.note ? <div class="detail note-line">{c.note}</div> : null}
        </div>
        {status.kind === "unreachable" && !changed ? <button class="btn small" onClick={() => session.retry()}>Retry</button> : null}
      </div>
      {session.state.remotes.length ? (
        <div class="through" role="group" aria-label={`Through ${c.name}`}>
          <div class="kicker">THROUGH {c.name.toUpperCase()}</div>
          {session.state.remotes.map((m) => (
            <div class="through-row" key={m.name} data-machine={m.name}>
              <span class={`dot ${m.connected && status.kind === "connected" ? "ok" : "bad"}`} />
              <div class="body">
                <div><strong>{m.name}</strong> <span class="muted">· {status.kind !== "connected" ? "last known" : m.connected ? "connected" : remoteStateText(m)}</span></div>
                {!m.connected && m.reason ? <div class="detail">{m.reason.startsWith(`${m.name}: `) ? m.reason.slice(m.name.length + 2) : m.reason}</div> : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {changed ? (
        <div class="hostkey-card" role="alert">
          <strong>Host key changed — not connecting</strong>
          <p>{c.name} presented a different host key than the one this phone trusted. This can mean the machine was reinstalled, or someone is in between. Check the key on the machine before doing anything.</p>
          <div class="fp"><span>Trusted</span>{changed.expected}</div>
          <div class="fp"><span>Presented now</span>{changed.actual}</div>
          <p class="muted">{c.source === "host"
            ? `If the change is expected, update known_hosts on ${c.hostComputer ?? "your computer"} (connect once with ssh there), then refresh Machines.`
            : "If the change is expected, forget this machine and add it again."}</p>
        </div>
      ) : null}
      {notAuthorized ? (
        <p class="muted" style="font-size: 13px; margin: 8px 0 0">The machine rejected this phone's key. Add it to ~/.ssh/authorized_keys there.</p>
      ) : null}
      <div class="actions">
        {notAuthorized ? <button class="btn small" onClick={() => void copyKey()}>{copied ? "Copied" : "Copy public key"}</button> : null}
        {status.kind === "error" && !changed ? <button class="btn small" onClick={() => session.retry()}>Retry</button> : null}
        <button class={`btn small ${changed ? "danger" : ""}`} onClick={() => setForget(true)}>Forget machine</button>
      </div>
      {forget ? (
        <Sheet label="Forget machine" onClose={() => setForget(false)}>
          <h2>Forget {c.name}?</h2>
          <p>The phone stops connecting to it and drops its trusted host key. Nothing changes on the machine.{c.source === "host" ? ` It comes back the next time you refresh from ${c.hostComputer ?? "your computer"}.` : ""}</p>
          <div class="actions">
            <button class="btn" onClick={() => setForget(false)}>Cancel</button>
            <button class="btn danger" onClick={() => store.remove(c.id)}>Forget</button>
          </div>
        </Sheet>
      ) : null}
    </section>
  );
}
