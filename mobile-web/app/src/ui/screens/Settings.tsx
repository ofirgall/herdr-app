import { useEffect, useRef, useState } from "preact/hooks";
import type { PushPrefs } from "../../host/api";
import type { NotifyState } from "../../host/push";
import { Icon, Sheet } from "../components";
import { useSubscription } from "../hooks";
import { hrefOf } from "../route";
import { useServices } from "../services";
import { openResetSheet } from "../sheets/ResetSheet";
import { notifyNote } from "./Pair";

export function Switch({ label, checked, disabled, onChange, note }: { label: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void; note?: string }) {
  return (
    <div class={`setting ${disabled ? "disabled" : ""}`}>
      <div class="setting-text">
        <div class="setting-label" id={`l-${label}`}>{label}</div>
        {note ? <div class="setting-note">{note}</div> : null}
      </div>
      <button
        type="button" role="switch" class={`switch ${checked ? "on" : ""}`} aria-checked={checked} aria-labelledby={`l-${label}`}
        disabled={disabled} onClick={() => onChange(!checked)}
      ><span class="knob" /></button>
    </div>
  );
}

export function SettingsScreen() {
  const { host, push, deviceKey, demo, fakePush, store } = useServices();
  useSubscription(host.pairing);
  useSubscription(store.layout);
  const changes = store.layout.total();
  const rec = host.pairing.get();
  const [state, setState] = useState<NotifyState | null>(null);
  const [prefs, setPrefs] = useState<PushPrefs | null>(rec?.prefs ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fingerprint, setFingerprint] = useState("");
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const [unpaired, setUnpaired] = useState<{ name: string; computer: string } | null>(null);
  const live = useRef(true);
  const paired = !!rec;

  useEffect(() => {
    live.current = true;
    void push.state().then((s) => live.current && setState(s), () => live.current && setState({ kind: "unsupported" }));
    void deviceKey().then((k) => live.current && setFingerprint(k.fingerprint), () => undefined);
    if (paired) void push.prefs().then((p) => live.current && setPrefs(p), () => undefined);
    return () => { live.current = false; };
  }, [push, paired]);

  const toggle = async (on: boolean) => {
    setBusy(true);
    setError("");
    try {
      const s = on ? await push.enable() : await push.disable();
      if (live.current) setState(s);
    } catch (e) {
      if (live.current) setError(`Couldn't turn notifications ${on ? "on" : "off"}: ${(e as Error).message}`);
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const setPref = async (k: keyof PushPrefs, v: boolean) => {
    if (!prefs) return;
    const before = prefs;
    setPrefs({ ...prefs, [k]: v });
    try {
      const p = await push.setPrefs({ [k]: v });
      if (live.current) setPrefs(p);
    } catch (e) {
      if (live.current) { setPrefs(before); setError(`Couldn't save: ${(e as Error).message}`); }
    }
  };

  const unpair = async () => {
    if (!rec) return;
    setConfirmUnpair(false);
    await push.disable().catch(() => undefined);
    host.unpair();
    setUnpaired({ name: rec.device.name, computer: rec.computer });
    setState({ kind: "not-paired" });
  };

  const on = state?.kind === "on";
  const usable = state?.kind === "on" || state?.kind === "off";
  const prefsOff = !paired || !prefs;

  return (
    <div class="screen">
      <div class="topbar">
        <a class="back" href={hrefOf({ name: "machines" })} aria-label="Back">{Icon.back()}</a>
        <h1>Settings</h1>
        <span class="spacer" />
      </div>

      {unpaired ? (
        <div class="note" role="status">
          This phone forgot {unpaired.computer}. To remove its key there too, run <code>herdr-mobile revoke {unpaired.name}</code> on the computer.
        </div>
      ) : null}

      <h2 class="section-title">Notifications</h2>
      <section class="card settings-card" aria-label="Notifications">
        <Switch label="Notifications" checked={on} disabled={busy || !usable} onChange={(v) => void toggle(v)} note={notifyNote(state)} />
        <Switch label="Needs you" checked={prefs?.needsYou ?? true} disabled={prefsOff} onChange={(v) => void setPref("needsYou", v)} note="An agent is blocked or hit an error." />
        <Switch label="Finished" checked={prefs?.finished ?? false} disabled={prefsOff} onChange={(v) => void setPref("finished", v)} note="An agent finished a turn you haven't seen." />
        {prefs && prefs.commandDone !== undefined ? (
          <Switch label="Command finished" checked={prefs.commandDone} disabled={prefsOff} onChange={(v) => void setPref("commandDone", v)} note="A command you're watching ended." />
        ) : null}
        {prefs && prefs.ezJobs !== undefined ? (
          <Switch label="Worktrees" checked={prefs.ezJobs} disabled={prefsOff} onChange={(v) => void setPref("ezJobs", v)} note="A worktree you started is ready, or couldn't be made." />
        ) : null}
        <Switch label="Hide agent text" checked={prefs?.hideText ?? false} disabled={prefsOff} onChange={(v) => void setPref("hideText", v)} note="Notifications say only “An agent needs you”." />
        <div class="setting-foot" data-testid="subscription">
          {paired ? (on ? "This phone is subscribed. Test it with herdr-mobile push-test on the computer." : "This phone is not subscribed.") : "Pair with your computer to get notifications."}
        </div>
        {demo && fakePush ? <button class="btn small" onClick={() => void fakePush()}>Send a fake push (demo)</button> : null}
      </section>
      {error ? <div class="error" role="alert">{error}</div> : null}

      <h2 class="section-title">Phone layout</h2>
      <section class="card settings-card" aria-label="Phone layout" data-testid="phone-layout">
        <div class="kv"><span>Changes on this phone</span><strong data-testid="phone-layout-count">{changes}</strong></div>
        <div class="setting-foot">Order, groups, pins and hidden spaces you set here stay on this phone. Your computer's sidebar does not change.</div>
        <div class="actions">
          <a class="btn" href={hrefOf({ name: "arrange" })}>Arrange</a>
          <button class="btn danger" disabled={!changes} onClick={() => openResetSheet()}>Reset to PC layout{changes ? ` · ${changes}` : ""}</button>
        </div>
      </section>

      <h2 class="section-title">This device</h2>
      <section class="card settings-card" aria-label="This device">
        <div class="kv"><span>Name</span><strong>{rec?.device.name ?? "Not paired"}</strong></div>
        <div class="kv"><span>Key</span><span class="mono fp-small" data-testid="device-fingerprint">{fingerprint || "…"}</span></div>
        {rec ? <div class="kv"><span>Paired with</span><strong>{rec.computer}</strong></div> : null}
      </section>
      {rec ? (
        <button class="btn danger block" onClick={() => setConfirmUnpair(true)}>Unpair</button>
      ) : (
        <a class="btn primary block" href={hrefOf({ name: "pair" })}>Pair with your computer</a>
      )}

      {confirmUnpair && rec ? (
        <Sheet label="Unpair" onClose={() => setConfirmUnpair(false)}>
          <h2>Unpair from {rec.computer}?</h2>
          <p>This phone forgets {rec.computer} and its token, and stops notifications. Machines you added by hand stay.</p>
          <p>The computer still trusts this phone's key until you run <code>herdr-mobile revoke {rec.device.name}</code> there.</p>
          <div class="actions">
            <button class="btn" onClick={() => setConfirmUnpair(false)}>Cancel</button>
            <button class="btn danger" onClick={() => void unpair()}>Unpair</button>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}
