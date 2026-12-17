import { useEffect, useRef, useState } from "preact/hooks";
import { checkInstalled, localId, remoteStateText, startAgent, targetKey, type MachineSession } from "../../core";
import { spaceTitle } from "../../model/space-title";
import { estimateTermSize } from "../format";
import { useSubscription } from "../hooks";
import { hrefOf, navigate, terminalHref } from "../route";
import { useServices } from "../services";
import { requestId, useHostCall, viaHost } from "../sheets/host-call";
import { useFeature } from "../use-host";

export const AGENTS = ["claude", "codex", "pi"] as const;

type Check = { state: "checking" } | { state: "done"; have: string[] } | { state: "failed"; message: string };

/** One check per connection (each check runs a short-lived terminal on the machine). */
const checks = new Map<string, Promise<string[]>>();

/** Where an agent can start: a stored machine, or a machine its core reaches (`on`). */
export interface Target {
  key: string;
  name: string;
  session: MachineSession;
  on?: string;
  available: boolean;
  /** Why it can't be picked now. */
  reason?: string;
  /** Short state shown in the picker ("offline", "unreachable"). */
  short?: string;
}

/**
 * Every stored machine, each followed by the machines its core reaches (`machine.list`). A
 * reached machine also connected directly (added by hand) is offered once, directly.
 */
export function targets(sessions: readonly MachineSession[]): Target[] {
  const out: Target[] = [];
  const direct = new Set(sessions.filter((s) => s.state.status.kind === "connected").map((s) => s.config.name));
  for (const s of sessions) {
    const up = s.state.status.kind === "connected";
    out.push({ key: s.config.id, name: s.config.name, session: s, available: up, ...(up ? {} : { short: "offline", reason: `${s.config.name} is not connected.` }) });
    for (const m of s.state.remotes) {
      if (direct.has(m.name)) continue;
      const available = up && m.connected;
      const short = !up ? "offline" : remoteStateText(m);
      const reason = !up ? `${s.config.name} is not connected.` : m.reason;
      out.push({ key: targetKey(s.config.id, m.name), name: m.name, session: s, on: m.name, available, ...(available ? {} : { short, reason }) });
    }
  }
  return out;
}

/** "nas: timed out" → "timed out" (the name is shown already). */
const unprefixed = (reason: string, name: string) => (reason.startsWith(`${name}: `) ? reason.slice(name.length + 2) : reason);

/** `#/new?machine=<target key>&space=<space id>`: New agent prefilled for a space (its `+`, the space sheet's New agent). */
export const newAgentHref = (machineKey: string, spaceId: string): string => `#/new?machine=${encodeURIComponent(machineKey)}&space=${encodeURIComponent(spaceId)}`;

interface Prefill { machine?: string; space?: string }

function readPrefill(hash = location.hash): Prefill {
  const q = new URLSearchParams(hash.split("?", 2)[1] ?? "");
  return { ...(q.get("machine") ? { machine: q.get("machine")! } : {}), ...(q.get("space") ? { space: q.get("space")! } : {}) };
}

export interface NewAgentProps {
  /** Swappable for tests. */
  check?: typeof checkInstalled;
  start?: typeof startAgent;
}

/** Remounts the form when the hash's prefill changes (`#/new` → `#/new?machine=…&space=…`). */
export function NewAgentScreen(props: NewAgentProps) {
  const [pre, setPre] = useState<Prefill>(readPrefill);
  useEffect(() => {
    const on = () => setPre((cur) => { const n = readPrefill(); return n.machine === cur.machine && n.space === cur.space ? cur : n; });
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return <NewAgentForm key={`${pre.machine ?? ""}|${pre.space ?? ""}`} pre={pre} {...props} />;
}

function NewAgentForm({ check = checkInstalled, start = startAgent, pre }: NewAgentProps & { pre: Prefill }) {
  const { machines, store } = useServices();
  useSubscription(machines);
  const sessions = machines.list();
  const all = targets(sessions);
  const [targetId, setTargetId] = useState<string | undefined>(pre.machine);
  const target: Target | undefined = all.find((t) => t.key === targetId) ?? all.find((t) => t.available) ?? all[0];
  const session = target?.session;
  const on = target?.on;
  // The chosen machine's spaces: its own document's (the core's, or the reached machine's read through it).
  const spaces = (session?.state.layout.spaces ?? []).filter((s) => (s.machine ?? undefined) === on);
  // null: follow the default (first space; the space's folder) until the person picks or types.
  const [spaceId, setSpaceId] = useState<string | null>(pre.space ?? null);
  const space = spaces.find((s) => s.id === spaceId) ?? spaces[0];
  const [folderTyped, setFolder] = useState<string | null>(null);
  const folder = folderTyped ?? space?.folder ?? "";
  const [program, setProgram] = useState<string>("claude");
  // The computer's default agent: its first-run tile (`GET /api/new-space/options`), when the host serves it.
  const hostCall = useHostCall();
  const agentAction = useFeature("actions.agent").available;
  const hostOk = agentAction && viaHost(session) && !!hostCall;
  const [defaultTile, setDefaultTile] = useState<{ key: string; name: string } | undefined>(undefined);
  const picked = useRef(false);
  const defaultKey = useRef<string | undefined>(undefined);
  defaultKey.current = defaultTile?.key;
  const token = hostCall?.token;
  useEffect(() => {
    setDefaultTile(undefined);
    if (!hostOk || !hostCall) return;
    let live = true;
    void hostCall.api.newSpaceOptions(hostCall.token, on).then((r) => {
      if (!live || !r.ok) return;
      const t = (r.data.tiles ?? []).find((x: any) => x?.tag === "default" && x.key !== "terminal");
      if (t) { setDefaultTile({ key: String(t.key), name: String(t.name ?? t.key) }); if (!picked.current) setProgram(String(t.key)); }
    });
    return () => { live = false; };
  }, [hostOk, token, on]);
  const choices: { key: string; name: string }[] = [...AGENTS.map((a) => ({ key: a as string, name: a as string })), ...(defaultTile && !(AGENTS as readonly string[]).includes(defaultTile.key) ? [defaultTile] : [])];
  const [prompt, setPrompt] = useState("");
  const [checkState, setCheck] = useState<Check>({ state: "checking" });
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const connected = !!target?.available;
  const epoch = session?.state.epoch;
  const key = target?.key;

  useEffect(() => {
    if (!session || !connected || !key) return;
    const checkKey = `${key}:${epoch}`;
    let p = checks.get(checkKey);
    if (!p) {
      p = check(session, [...AGENTS], undefined, on);
      checks.set(checkKey, p);
      p.catch(() => checks.delete(checkKey));
    }
    let live = true;
    setCheck({ state: "checking" });
    p.then(
      (have) => {
        if (!live) return;
        setCheck({ state: "done", have });
        setProgram((cur) => (have.includes(cur) || cur === defaultKey.current ? cur : have[0] ?? cur));
      },
      (e) => live && setCheck({ state: "failed", message: e instanceof Error ? e.message : String(e) }),
    );
    return () => { live = false; };
  }, [session, key, on, connected, epoch, check]);

  if (!sessions.length) {
    return (
      <div class="screen with-tabs">
        <h1 class="screen-title">New agent</h1>
        <div class="empty">
          <div class="big">No machines yet</div>
          <a class="btn primary" href={hrefOf({ name: "add-machine" })}>Add machine</a>
        </div>
      </div>
    );
  }

  const installed = (name: string) => checkState.state !== "done" || checkState.have.includes(name) || name === defaultTile?.key;
  const recents = key ? store.recentFolders(key) : [];
  const canStart = !!session && connected && !!folder.trim() && installed(program) && checkState.state !== "checking" && !starting;

  const onStart = async (e: Event) => {
    e.preventDefault();
    if (!session || !canStart) return;
    setStarting(true);
    setError("");
    try {
      const size = estimateTermSize(window.innerWidth, window.innerHeight);
      const cwd = folder.trim();
      const spaceLabel = space?.id ? localId(space.id, on) : undefined;
      // The host starts it in a tab of the space (the computer's tile, `on_new_space`); only for the space's own folder.
      const inSpace = space?.tabs.flatMap((t) => t.terminals)[0];
      let address: string;
      if (hostOk && hostCall && inSpace && cwd === space?.folder) {
        const task = prompt.trim();
        const r = await hostCall.api.startAgent(hostCall.token, { requestId: requestId(), ...(on ? { machine: on } : {}), address: inSpace, tile: program, ...(task ? { task } : {}) });
        if (!r.ok) throw new Error(r.error);
        address = r.data.terminal;
      } else {
        address = await start(session, { program, cwd, prompt: prompt.trim() || undefined, ...size, space: spaceLabel, ...(on ? { on } : {}) });
      }
      store.rememberFolder(key!, cwd);
      navigate(terminalHref(session.config.id, address));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStarting(false);
    }
  };

  return (
    <div class="screen with-tabs">
      <h1 class="screen-title">New agent</h1>
      <form class="form" onSubmit={onStart}>
        <label class="field">
          <span>Machine</span>
          <select value={key} onChange={(e) => { setTargetId((e.target as HTMLSelectElement).value); setSpaceId(null); setFolder(null); setError(""); }}>
            {all.map((t) => (
              <option key={t.key} value={t.key} disabled={!t.available}>
                {t.name}{t.short ? ` (${t.short})` : ""}
              </option>
            ))}
          </select>
          {all.some((t) => t.on && !t.available && t.session.state.status.kind === "connected") ? (
            <span class="hint" data-testid="unavailable">
              {all.filter((t) => t.on && !t.available && t.session.state.status.kind === "connected").map((t) => (
                <span key={t.key} style="display: block"><strong>{t.name}</strong> can't be used now: {unprefixed(t.reason ?? t.short ?? "unreachable", t.name)}</span>
              ))}
            </span>
          ) : null}
        </label>
        <label class="field">
          <span>Space</span>
          <select value={space?.id ?? ""} disabled={!spaces.length} onChange={(e) => { setSpaceId((e.target as HTMLSelectElement).value); setFolder(null); }}>
            {spaces.length ? spaces.map((s) => <option key={s.id} value={s.id}>{spaceTitle(s)}</option>) : <option value="">No spaces on this machine</option>}
          </select>
          {!spaces.length ? <span class="hint">Herdr puts it in a space when the desktop next opens.</span> : null}
        </label>
        <label class="field">
          <span>Folder</span>
          <input class="mono" value={folder} placeholder="~/code/project" autocapitalize="off" autocorrect="off" spellcheck={false}
            onInput={(e) => setFolder((e.target as HTMLInputElement).value)} />
        </label>
        {recents.length ? (
          <div class="chips" aria-label="Recent folders">
            {recents.map((f) => (
              <button type="button" key={f} class={`chip mono ${f === folder ? "on" : ""}`} onClick={() => setFolder(f)}>{f}</button>
            ))}
          </div>
        ) : null}
        <div class="field">
          <span>Agent</span>
          <div class="agents-pick" role="radiogroup" aria-label="Agent">
            {choices.map(({ key: a, name }) => {
              const ok = installed(a);
              return (
                <button type="button" key={a} role="radio" aria-checked={program === a} class={`agent-opt ${program === a ? "on" : ""}`} disabled={!ok}
                  onClick={() => { picked.current = true; setProgram(a); }}>
                  {name}{defaultTile?.key === a && !(AGENTS as readonly string[]).includes(a) ? <small>default</small> : null}
                  {!ok ? <small>not installed</small> : checkState.state === "checking" && connected ? <small>checking…</small> : null}
                </button>
              );
            })}
          </div>
          {checkState.state === "failed" ? <span class="hint">Couldn't check which agents are installed: {checkState.message}</span> : null}
        </div>
        <label class="field">
          <span>First prompt <span style="font-weight: 400">(optional)</span></span>
          <textarea value={prompt} placeholder="What should it do?" onInput={(e) => setPrompt((e.target as HTMLTextAreaElement).value)} />
        </label>
        {error ? <div class="error" role="alert">{error}</div> : null}
        {!connected && target ? <div class="error">{target.reason ?? `${target.name} is not connected.`}</div> : null}
        <button class="btn primary block" type="submit" disabled={!canStart}>{starting ? "Starting…" : "Start agent"}</button>
      </form>
    </div>
  );
}
