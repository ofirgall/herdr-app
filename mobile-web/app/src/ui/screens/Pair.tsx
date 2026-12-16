import { useEffect, useRef, useState } from "preact/hooks";
import { HostApiError, HostUnreachableError, type Excluded, type HostMachine } from "../../host/api";
import { formatCodeInput } from "../../host/pairing";
import { iosTab } from "../../host/platform";
import type { NotifyState } from "../../host/push";
import { Icon } from "../components";
import { hrefOf, navigate } from "../route";
import { useServices } from "../services";
import { InstallSteps } from "./Welcome";

/** How often the waiting phone asks the computer (tests shorten it). */
export const pairTiming = { pollMs: 1000 };

type Step =
  | { kind: "checking" }
  | { kind: "no-host" }
  | { kind: "entry" }
  | { kind: "waiting"; id: string; fingerprint: string; offline?: boolean }
  | { kind: "ended"; title: string; message: string }
  | { kind: "paired"; computer: string; machines: HostMachine[]; excluded: Excluded[] }
  | { kind: "notify" };

/** What a refused `POST /api/pair` means for the person. */
export function pairErrorMessage(e: unknown): string {
  if (e instanceof HostUnreachableError) return "Couldn't reach your computer. Check that this phone is on your tailnet and try again.";
  if (!(e instanceof HostApiError)) return `Pairing failed: ${(e as Error)?.message ?? e}`;
  switch (e.reason) {
    case "invalid": return "That isn't a pairing code. It's 8 letters and digits, like ABCD-1234.";
    case "wrong": return "Wrong code. Check the code on your computer and type it again.";
    case "none": return "No pairing is in progress. Run herdr-mobile pair on your computer first.";
    case "expired": return "This code expired. Run herdr-mobile pair again for a new one.";
    case "used": return "This code was already used. Run herdr-mobile pair again for a new one.";
    case "locked": return "Too many wrong codes, so pairing is locked. Run herdr-mobile pair again for a new code.";
  }
  if (e.status === 429) return "Too many wrong codes, so pairing is locked. Run herdr-mobile pair again for a new code.";
  if (e.status === 410) return "This code can't be used any more. Run herdr-mobile pair again for a new one.";
  if (e.status === 403) return "The computer refused the code. Check it and try again.";
  if (e.status === 400) return `The computer refused the request: ${e.message}`;
  return `Pairing failed: ${e.message}`;
}

export function PairScreen() {
  const { host, platform, deviceKey, deviceName } = useServices();
  const [step, setStep] = useState<Step>({ kind: "checking" });
  const [code, setCode] = useState("");
  const [name, setName] = useState(deviceName);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const tab = iosTab(platform);

  useEffect(() => {
    let live = true;
    void host.api.health().then((ok) => { if (live) setStep(ok ? { kind: "entry" } : { kind: "no-host" }); });
    return () => { live = false; };
  }, [host]);

  // Poll the request once a second while waiting; stops on any end state and when leaving the screen.
  const waitingId = step.kind === "waiting" ? step.id : null;
  useEffect(() => {
    if (!waitingId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (title: string, message: string) => setStep({ kind: "ended", title, message });
    const poll = async () => {
      if (!live) return;
      try {
        const r = await host.api.pollPair(waitingId);
        if (!live) return;
        switch (r.state) {
          case "waiting":
            setStep((s) => (s.kind === "waiting" && s.offline ? { ...s, offline: false } : s));
            timer = setTimeout(poll, pairTiming.pollMs);
            return;
          case "declined": return end("Pairing declined", "The computer said no, so nothing was changed. If that was a mistake, run herdr-mobile pair again.");
          case "expired": return end("The request expired", "Nobody confirmed it in time. Run herdr-mobile pair again for a new code.");
          case "failed": return end("Pairing failed on the computer", `${r.error ? `${r.error}. ` : ""}Look at the terminal where herdr-mobile pair runs, then try again.`);
          case "paired-collected": return end("Already completed", "This request was already used. If this phone isn't paired, start over with a new code.");
          case "paired": {
            const rec = host.complete(r);
            setStep({ kind: "paired", computer: rec.computer, machines: r.machines, excluded: r.excluded ?? [] });
            return;
          }
        }
      } catch (e) {
        if (!live) return;
        if (e instanceof HostApiError && e.status === 404) return end("The request expired", "The computer no longer knows this request. Run herdr-mobile pair again for a new code.");
        // Offline for a moment: keep trying.
        setStep((s) => (s.kind === "waiting" ? { ...s, offline: true } : s));
        timer = setTimeout(poll, pairTiming.pollMs);
      }
    };
    timer = setTimeout(poll, pairTiming.pollMs);
    return () => { live = false; clearTimeout(timer); };
  }, [waitingId, host]);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy) return;
    const c = formatCodeInput(code).code;
    if (!c) { setError("Type the 8 letters and digits your computer shows, like ABCD-1234."); return; }
    setBusy(true);
    setError("");
    try {
      const key = await deviceKey();
      const { id } = await host.api.pair({ code: c, publicKeyLine: key.publicKeyLine, deviceName: name.trim() || deviceName });
      setStep({ kind: "waiting", id, fingerprint: key.fingerprint });
    } catch (err) {
      setError(pairErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const startOver = () => { setCode(""); setError(""); setStep({ kind: "entry" }); };

  let body;
  switch (step.kind) {
    case "checking":
      body = <p class="muted center">Looking for your computer…</p>;
      break;
    case "no-host":
      body = (
        <section class="card onboard-card" role="alert">
          <h2>This app isn't served by a Herdr host</h2>
          <p class="muted">Pairing works when you open the address <code>herdr-mobile start</code> prints on your computer. Here you can still add machines by hand.</p>
          <a class="btn primary block" href={hrefOf({ name: "add-machine" })}>Add a machine by hand</a>
        </section>
      );
      break;
    case "entry":
      body = tab ? <InstallSteps /> : (
        <form class="form" onSubmit={submit} noValidate>
          <p class="muted">Run <code>herdr-mobile pair</code> on your computer and type the code it shows.</p>
          <label class="field">
            <span>Pairing code</span>
            <input
              class="mono code-input" value={code} placeholder="ABCD-1234" maxLength={9}
              autocapitalize="characters" autocomplete="one-time-code" autocorrect="off" spellcheck={false} inputMode="text"
              onInput={(e) => setCode(formatCodeInput((e.target as HTMLInputElement).value).display)}
            />
          </label>
          <label class="field">
            <span>This phone's name</span>
            <input value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} autocapitalize="off" maxLength={40} />
            <span class="hint">Shown on your computer, and used to revoke this phone later.</span>
          </label>
          {error ? <div class="error" role="alert">{error}</div> : null}
          <button class="btn primary block" type="submit" disabled={busy || !formatCodeInput(code).code}>{busy ? "Sending…" : "Pair"}</button>
        </form>
      );
      break;
    case "waiting":
      body = (
        <section class="onboard-card waiting" aria-live="polite">
          <h2>Check this matches your computer</h2>
          <p class="muted">Your computer shows this phone's key fingerprint and asks to confirm. Answer yes there if it's the same.</p>
          <div class="fp-big" data-testid="own-fingerprint">{step.fingerprint}</div>
          <p class="muted center"><span class="spinner" aria-hidden="true" /> {step.offline ? "Can't reach your computer, still trying…" : "Waiting for your computer…"}</p>
          <button class="btn block" onClick={startOver}>Cancel</button>
        </section>
      );
      break;
    case "ended":
      body = (
        <section class="card onboard-card" role="alert">
          <h2>{step.title}</h2>
          <p class="muted">{step.message}</p>
          <button class="btn primary block" onClick={startOver}>Start over</button>
        </section>
      );
      break;
    case "paired":
      body = (
        <section class="onboard-card">
          <div class="success-mark">{Icon.check()}</div>
          <h2>Paired with {step.computer}</h2>
          <p class="muted">Agents on {step.computer} and on the machines it reaches show on this phone.</p>
          {step.excluded.length ? (
            <>
              <p class="muted">Not reachable from the phone:</p>
              <ul class="plain-list excluded" aria-label="Not reachable">
                {step.excluded.map((x) => <li key={x.name}><strong>{x.name}</strong> <span class="muted">{x.reason}</span></li>)}
              </ul>
            </>
          ) : null}
          <button class="btn primary block" onClick={() => setStep({ kind: "notify" })}>Continue</button>
        </section>
      );
      break;
    case "notify":
      body = <NotifyStep done={() => navigate(hrefOf({ name: "agents" }))} />;
      break;
  }

  const back = step.kind === "paired" || step.kind === "notify" ? null : (
    <a class="back" href={hrefOf({ name: "welcome" })} aria-label="Back">{Icon.back()}</a>
  );
  return (
    <div class="screen onboard">
      <div class="topbar">
        {back ?? <span class="spacer" />}
        <h1>{step.kind === "notify" ? "Notifications" : "Pair"}</h1>
        <span class="spacer" />
      </div>
      {body}
    </div>
  );
}

/** What a notification state means, as one line (Settings and the onboarding step). */
export function notifyNote(s: NotifyState | null): string {
  switch (s?.kind) {
    case "ios-tab": return "Add to Home Screen to get notifications.";
    case "insecure": return "Unavailable over plain HTTP. Open the app at its https:// address.";
    case "unsupported": return "This browser can't receive notifications here.";
    case "denied": return "Blocked in system settings. Allow notifications for Herdr there, then come back.";
    case "not-paired": return "Pair with your computer to get notifications.";
    case "on": return "On. You'll hear when an agent needs you.";
    case "off": return "Off.";
    default: return "";
  }
}

/** The last onboarding step: turn on notifications (from a tap), or not now. */
export function NotifyStep({ done }: { done: () => void }) {
  const { push } = useServices();
  const [state, setState] = useState<NotifyState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    void push.state().then((s) => live.current && setState(s), () => live.current && setState({ kind: "unsupported" }));
    return () => { live.current = false; };
  }, [push]);

  const turnOn = async () => {
    setBusy(true);
    setError("");
    try {
      const s = await push.enable();
      if (!live.current) return;
      setState(s);
      if (s.kind === "on") done();
    } catch (e) {
      if (live.current) setError(`Couldn't turn notifications on: ${(e as Error).message}`);
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const blocked = state && state.kind !== "off" && state.kind !== "on";
  return (
    <section class="onboard-card">
      <div class="bell">{Icon.bell()}</div>
      <h2>Turn on notifications</h2>
      <p class="muted">Get a notification when an agent needs you, even when the app is closed. You choose what you hear about in Settings.</p>
      {blocked ? <div class="note" role="status">{notifyNote(state)}</div> : null}
      {error ? <div class="error" role="alert">{error}</div> : null}
      {blocked ? null : <button class="btn primary block" disabled={busy || !state} onClick={() => void turnOn()}>{busy ? "Turning on…" : "Turn on notifications"}</button>}
      <button class="btn block" onClick={done}>{blocked ? "Continue" : "Not now"}</button>
    </section>
  );
}
