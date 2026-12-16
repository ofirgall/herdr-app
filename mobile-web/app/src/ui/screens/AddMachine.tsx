import { useEffect, useState } from "preact/hooks";
import { classifyError } from "../../core";
import { HostKeyRejectedError, KeyNotAuthorizedError } from "../../ssh/ssh";
import type { MachineConfig } from "../../transport";
import { Icon, Sheet } from "../components";
import { statusText } from "../format";
import { hrefOf, navigate } from "../route";
import { useServices } from "../services";

type Failure =
  | { kind: "key" }
  | { kind: "rejected" }
  | { kind: "other"; message: string };

interface Ask { fingerprint: string; answer(ok: boolean): void }

export function failureOf(e: unknown): Failure {
  if (e instanceof KeyNotAuthorizedError) return { kind: "key" };
  if (e instanceof HostKeyRejectedError) return { kind: "rejected" };
  const st = classifyError(e);
  return { kind: "other", message: st.kind === "error" ? `Couldn't connect: ${st.message}` : st.kind === "unreachable" ? `Unreachable: ${st.reason}` : statusText(st) };
}

export function AddMachineScreen() {
  const { store, deviceKey, testConnection, clipboard } = useServices();
  const [f, setF] = useState({ name: "", host: "", user: "", port: "22", relayUrl: "", relayToken: "" });
  const [key, setKey] = useState<{ line: string; fingerprint: string } | null>(null);
  const [keyError, setKeyError] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [invalid, setInvalid] = useState("");
  const [ask, setAsk] = useState<Ask | null>(null);
  const [trusted, setTrusted] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (failure || invalid) (document.querySelector(".form [role=alert]") as HTMLElement | null)?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [failure, invalid]);

  useEffect(() => {
    deviceKey().then((k) => setKey({ line: k.publicKeyLine, fingerprint: k.fingerprint }), (e) => setKeyError(String(e?.message ?? e)));
  }, [deviceKey]);

  const set = (k: keyof typeof f) => (e: Event) => setF({ ...f, [k]: (e.target as HTMLInputElement).value });

  const copy = async () => {
    if (!key) return;
    try { await clipboard.writeText(key.line); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* the line is selectable */ }
  };

  const config = (): Omit<MachineConfig, "id"> | null => {
    const port = Number(f.port || "22");
    const missing = (["name", "host", "user", "relayUrl"] as const).filter((k) => !f[k].trim());
    if (missing.length) { setInvalid(`Fill in ${missing.map((m) => (m === "relayUrl" ? "relay URL" : m)).join(", ")}.`); return null; }
    if (!Number.isInteger(port) || port < 1 || port > 65535) { setInvalid("Port must be a number from 1 to 65535."); return null; }
    if (!/^wss?:\/\//i.test(f.relayUrl.trim())) { setInvalid("The relay URL starts with wss:// (or ws:// on a local network)."); return null; }
    setInvalid("");
    return { name: f.name.trim(), host: f.host.trim(), user: f.user.trim(), port, relayUrl: f.relayUrl.trim(), relayToken: f.relayToken };
  };

  const save = (c: Omit<MachineConfig, "id">, fingerprint?: string) => {
    store.add(fingerprint ? { ...c, hostKeyFingerprint: fingerprint } : c);
    navigate(hrefOf({ name: "machines" }));
  };

  const test = async (e: Event) => {
    e.preventDefault();
    const c = config();
    if (!c || busy) return;
    setBusy(true);
    setFailure(null);
    let accepted: string | undefined;
    try {
      const r = await testConnection({ ...c, id: "test" }, (fingerprint) =>
        new Promise<boolean>((resolve) => setAsk({ fingerprint, answer: (ok) => { setAsk(null); if (ok) accepted = fingerprint; resolve(ok); } })),
      );
      save(c, r.fingerprint || accepted);
    } catch (err) {
      setTrusted(accepted);
      setFailure(failureOf(err));
      setBusy(false);
    }
  };

  const saveAnyway = () => { const c = config(); if (c) save(c, trusted); };

  return (
    <div class="screen">
      <div class="topbar">
        <a class="back" href={hrefOf({ name: "machines" })} aria-label="Back">{Icon.back()}</a>
        <h1>Add machine</h1>
        <span class="spacer" />
      </div>
      <form class="form" onSubmit={test} noValidate>
        <label class="field"><span>Name</span><input value={f.name} onInput={set("name")} placeholder="vps" autocapitalize="off" /></label>
        <div class="row2">
          <label class="field"><span>Host</span><input class="mono" value={f.host} onInput={set("host")} placeholder="vps.example.com" autocapitalize="off" autocorrect="off" spellcheck={false} inputMode="url" /></label>
          <label class="field"><span>Port</span><input class="mono" value={f.port} onInput={set("port")} inputMode="numeric" /></label>
        </div>
        <label class="field"><span>User</span><input class="mono" value={f.user} onInput={set("user")} placeholder="me" autocapitalize="off" autocorrect="off" spellcheck={false} /></label>
        <label class="field"><span>Relay URL</span><input class="mono" value={f.relayUrl} onInput={set("relayUrl")} placeholder="wss://relay.example.com" autocapitalize="off" autocorrect="off" spellcheck={false} inputMode="url" /></label>
        <label class="field"><span>Relay token</span><input class="mono" type="password" value={f.relayToken} onInput={set("relayToken")} autocapitalize="off" autocomplete="off" /></label>

        <section class="card keycard" aria-label="Key on this phone">
          <div class="kicker"><span>KEY ON THIS PHONE</span><span>ed25519</span></div>
          {key ? <div class="line" data-testid="public-key">{key.line}</div> : <div class="line muted">{keyError || "Making the key…"}</div>}
          <button type="button" class="btn" onClick={() => void copy()} disabled={!key}>{copied ? "Copied" : "Copy public key"}</button>
          <div class="hint">Add it to ~/.ssh/authorized_keys on the machine. The private key never leaves this phone.</div>
        </section>

        {invalid ? <div class="error" role="alert">{invalid}</div> : null}
        {failure?.kind === "key" ? (
          <div class="error" role="alert">
            The machine rejected this phone's key: it is not in ~/.ssh/authorized_keys for {f.user || "that user"}. Copy the key, add it there, and test again.
            <div style="margin-top: 10px; display: flex; gap: 8px">
              <button type="button" class="btn small" onClick={() => void copy()}>{copied ? "Copied" : "Copy public key again"}</button>
            </div>
          </div>
        ) : null}
        {failure?.kind === "rejected" ? <div class="error" role="alert">You didn't trust the host key, so nothing was saved.</div> : null}
        {failure?.kind === "other" ? (
          <div class="error" role="alert">
            {failure.message}
            <div style="margin-top: 10px"><button type="button" class="btn small" onClick={saveAnyway}>Save anyway</button></div>
          </div>
        ) : null}
        <button class="btn primary block" type="submit" disabled={busy}>{busy ? "Testing…" : "Test and save"}</button>
      </form>
      {ask ? (
        <Sheet label="Trust host key">
          <h2>Trust this machine?</h2>
          <p>First connection to {f.host}. Check that this fingerprint matches the machine's host key (ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub).</p>
          <div class="fp">{ask.fingerprint}</div>
          <div class="actions">
            <button type="button" class="btn" onClick={() => ask.answer(false)}>Cancel</button>
            <button type="button" class="btn primary" onClick={() => ask.answer(true)}>Trust</button>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}
