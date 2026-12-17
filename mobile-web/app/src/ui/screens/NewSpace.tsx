/**
 * New space (ux-spec 5.1, spec space-creation): three steps in one full-screen flow. The state is a
 * signal, so Back keeps every choice; it is cleared when the screen goes away. Everything the host
 * knows comes from `GET /api/new-space/options`, `/api/projects` and `/api/projects/branches`; Create
 * is `POST /api/actions/new-space`. The shared logic (cards, search, branch names) is the new-space
 * model of `@herdr/agent-model`.
 */
import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { basename, branchError, keepTile, rank, suggestBranch, tilde, typedPath, workspaceCards } from "@herdr/agent-model/new-space.js";
import { targetKey } from "../../core";
import type { BranchRow, DataResult, NewSpaceAnswer, NewSpaceBody, NewSpaceOptions, Projects } from "../../host/api";
import { Icon } from "../components";
import { useSubscription } from "../hooks";
import { hrefOf, navigate, terminalHref } from "../route";
import { focusCreating } from "../rows/CreatingRow";
import { useServices } from "../services";
import { toast } from "../toasts";
import { useHostData } from "../use-host";

const TERMINAL_REASON = "A terminal takes no first message: it's a plain shell.";
const COMMAND_REASON = "AI runs a command line, which can't take a first message. Pick an agent to give it one.";

export interface Tile { key: string; name: string; tag: string | null; takesTask: boolean; tip?: string }
export interface Card { path: string; name: string; branch: string | null; repo: string | null; is_git: boolean | null; default_branch: string | null; tags: string[] }

const TERMINAL_ONLY: Tile[] = [{ key: "terminal", name: "Terminal", tag: "default", takesTask: false, tip: "A plain shell, nothing else started" }];

interface Flow {
  step: 1 | 2 | 3;
  tile: string | null;
  task: string;
  /** The host's machine name; null is this computer. */
  machine: string | null;
  query: string;
  card: Card | null;
  newBranch: boolean;
  branch: string | null;
  name: string;
  tab: string;
}
const fresh = (): Flow => ({ step: 1, tile: null, task: "", machine: null, query: "", card: null, newBranch: false, branch: null, name: "", tab: "" });
/** Design D: the choices live here, not in the component, so Back (and a remount) keeps them. */
export const flow = signal<Flow>(fresh());
const patch = (p: Partial<Flow>) => { flow.value = { ...flow.value, ...p }; };

export interface NewSpaceProps {
  /** Preset machine: a stored machine and, when its core reaches the machine, that name. */
  machineId?: string;
  on?: string;
  /** A group on that machine: the new space joins it on this phone. */
  group?: string;
  /** The folder of the space or agent the flow was opened from ("here"). */
  folder?: string;
}

type Load<T> = { state: "loading" } | { state: "ok"; data: T } | { state: "failed"; error: string };

function useLoad<T>(key: string, run: (() => Promise<DataResult<T>>) | null): Load<T> {
  const [v, setV] = useState<{ key: string; load: Load<T> }>({ key, load: { state: "loading" } });
  useEffect(() => {
    if (!run) return undefined;
    let live = true;
    setV({ key, load: { state: "loading" } });
    run().then(
      (r) => live && setV({ key, load: r.ok ? { state: "ok", data: r.data } : { state: "failed", error: r.error } }),
      (e) => live && setV({ key, load: { state: "failed", error: e instanceof Error ? e.message : String(e) } }),
    );
    return () => { live = false; };
  }, [key]);
  return v.key === key ? v.load : { state: "loading" };
}

/** `/Users/me` or `/home/me` from a card's path, or the home card's. */
function guessHome(cards: Card[]): string {
  const home = cards.find((c) => c.name === "~");
  if (home) return home.path;
  for (const c of cards) {
    const m = /^(\/Users\/[^/]+|\/home\/[^/]+)(\/|$)/.exec(c.path);
    if (m) return m[1]!;
  }
  return "";
}

/** A typed folder as a card: absolute, or `~…` (the host expands that one). */
function typedCard(text: string, home: string): Card | null {
  const t = String(typedPath(text, home) ?? (/^~(\/|$)/.test(text.trim()) ? text.trim() : "")).replace(/(.)\/+$/, "$1");
  if (!t) return null;
  return { path: t, name: t === "~" ? "~" : basename(t), branch: null, repo: null, is_git: null, default_branch: null, tags: ["use this folder"] };
}

export function NewSpaceScreen({ machineId, on, group, folder }: NewSpaceProps = {}) {
  const { host, machines, store } = useServices();
  const hd = useHostData();
  useSubscription(machines);
  const f = flow.value;
  const token = host.pairing.get()?.token ?? "";
  const api = host.api;

  // Entering with a preset starts fresh; leaving clears the choices.
  const presetKey = `${machineId ?? ""}|${on ?? ""}|${group ?? ""}|${folder ?? ""}`;
  useEffect(() => {
    flow.value = { ...fresh(), machine: on ?? null };
    return () => { flow.value = fresh(); };
  }, [presetKey]);

  const computer = hd?.machine.value ?? null;
  const tools = hd?.machineTools.value ?? {};
  const chips: { name: string | null; label: string; up: boolean }[] = [
    { name: null, label: "This computer", up: true },
    ...Object.keys(tools).filter((n) => n !== computer).map((n) => ({ name: n, label: n, up: !!tools[n]!.reachable })),
  ];

  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [down, setDown] = useState<string | null>(null);

  const options = useLoad<NewSpaceOptions>(`o:${f.machine ?? ""}`, token ? () => api.newSpaceOptions(token, f.machine ?? undefined) : null);
  const projects = useLoad<Projects>("p", token && f.machine === null ? () => api.projects(token) : null);

  const tiles: Tile[] = options.state === "ok" && options.data.tiles?.length ? options.data.tiles : TERMINAL_ONLY;
  const tileKey = keepTile(tiles, f.tile) as string | null;
  const tile = tiles.find((t) => t.key === tileKey) ?? tiles[0]!;
  const taskReason = tile.key === "terminal" ? TERMINAL_REASON : !tile.takesTask ? COMMAND_REASON : "";
  const ez = options.state === "ok" ? options.data.ez : true;

  const base: Card[] = options.state === "ok" ? (options.data.cards as Card[]) : [];
  const home = guessHome(base);
  const here = folder ? folder.replace(/(.)\/+$/, "$1") : "";
  const merged: Card[] = here
    ? [{ ...(base.find((c) => c.path === here) ?? { path: here, name: basename(here), branch: null, repo: null, is_git: null, default_branch: null }), tags: [...new Set(["here", ...(base.find((c) => c.path === here)?.tags ?? [])])] } as Card, ...base.filter((c) => c.path !== here)]
    : base;
  const query = f.query.trim();
  let cards: Card[] = merged;
  if (query) {
    const ws: Card[] = projects.state === "ok" ? (workspaceCards(projects.data.workspaces, home) as Card[]).filter((c) => !merged.some((m) => m.path === c.path)) : [];
    cards = rank([...merged, ...ws], query, home) as Card[];
    const typed = typedCard(query, home);
    if (typed && !cards.some((c) => c.path === typed.path)) cards = [typed, ...cards];
  }

  const hostId = machines.list().find((s) => s.config.source === "host")?.config.id ?? machineId ?? "";

  async function create(card: Card, o: { branch?: string; name?: string; tab?: string }, busyText: string) {
    setError("");
    setBusy(busyText);
    const body: NewSpaceBody = {
      requestId: crypto.randomUUID(),
      ...(f.machine ? { machine: f.machine } : {}),
      folder: card.path,
      tile: tile.key,
      ...(f.task.trim() && !taskReason ? { task: f.task.trim() } : {}),
      ...(o.branch ? { branch: o.branch } : {}),
      ...(o.name ? { name: o.name } : {}),
      ...(o.tab ? { tab: o.tab } : {}),
    };
    let r: DataResult<NewSpaceAnswer>;
    try { r = await api.newSpace(token, body); } catch (e) { r = { ok: false, unavailable: true, status: 0, error: e instanceof Error ? e.message : String(e) }; }
    setBusy("");
    if (!r.ok) { setError(r.error); return; }
    const a = r.data as { terminal?: string; creating?: string; focus?: string; space?: string };
    // The new space joins the group on this phone only (design D4).
    if (group && a.space && (f.machine ?? undefined) === on) store.layout.add(targetKey(hostId, on), { kind: "setGroup", space: a.space, group });
    if (a.terminal) navigate(terminalHref(hostId, a.terminal));
    else if (a.creating) {
      toast(`Creating ${o.name || o.branch || card.name} · Its space opens when the worktree is ready.`);
      focusCreating(a.creating);
      navigate(hrefOf({ name: "spaces" }));
    } else if (a.focus) navigate(hrefOf({ name: "space", machineId: hostId, spaceId: a.focus }));
  }

  /** Whether the card is in git: the card says, else the host's place lookup. */
  async function gitOf(card: Card): Promise<Card> {
    if (card.is_git !== null) return card;
    try {
      const r = await api.place(token, card.path, f.machine ?? undefined);
      if (r.ok) return { ...card, is_git: !("git" in r.data), branch: "branch" in r.data ? r.data.branch : card.branch };
    } catch { /* treated as unknown */ }
    return card;
  }

  async function pick(card: Card) {
    setError("");
    setBusy("Looking at the folder…");
    const c = await gitOf(card);
    setBusy("");
    patch({ card: c, newBranch: false, branch: null });
    if (c.is_git === false) await create(c, {}, "Creating…");
    else patch({ step: 3 });
  }

  const back = () => { setError(""); patch({ step: (f.step - 1) as 1 | 2 }); };
  const steps = ["What do you want to run?", f.machine ? `Where on ${f.machine}?` : "Where?", "Branch and options"];

  return (
    <div class="screen ns">
      <div class="topbar">
        {f.step === 1
          ? <a class="back" href={hrefOf({ name: "spaces" })} aria-label="Back">{Icon.back()}</a>
          : <button class="back" aria-label="Back" onClick={back}>{Icon.back()}</button>}
        <h1>New space</h1>
        <span class="spacer" />
      </div>
      <div class="ns-progress" role="progressbar" aria-valuemin={1} aria-valuemax={3} aria-valuenow={f.step}><i style={`width:${(f.step / 3) * 100}%`} /></div>
      <h2 class="ns-step">{steps[f.step - 1]}</h2>

      {f.step === 1 ? (
        <div class="form">
          {options.state === "failed" ? <div class="hint" role="status">Could not check installed agents.</div> : null}
          <div class="ns-tiles" role="radiogroup" aria-label="What to run">
            {tiles.map((t) => (
              <button type="button" key={t.key} role="radio" aria-checked={t.key === tile.key} class={`agent-opt ${t.key === tile.key ? "on" : ""}`} onClick={() => patch({ tile: t.key })}>
                {t.name}
                {t.tag ? <small>{t.tag}</small> : null}
              </button>
            ))}
          </div>
          {tile.tip ? <div class="hint" data-testid="tip">{tile.tip}</div> : null}
          <label class="field">
            <span>What should it do? <span style="font-weight: 400">(optional)</span></span>
            <textarea value={taskReason ? "" : f.task} disabled={!!taskReason} placeholder="What should it do?" onInput={(e) => patch({ task: (e.target as HTMLTextAreaElement).value })} />
            {taskReason ? <span class="hint" data-testid="task-reason">{taskReason}</span> : null}
          </label>
          <div class="ns-links">
            <a class="link-btn" href={hrefOf({ name: "search", chats: true })}>Resume a past chat…</a>
            <a class="link-btn" href={hrefOf({ name: "new" })}>New agent in a space that is open…</a>
          </div>
          <button class="btn primary block" disabled={options.state === "loading"} onClick={() => patch({ step: 2 })}>Next</button>
        </div>
      ) : null}

      {f.step === 2 ? (
        <div class="form">
          <div class="chips" aria-label="Machine">
            {chips.map((c) => (
              <button type="button" key={c.label} class={`chip ${c.name === f.machine ? "on" : ""} ${c.up ? "" : "dim"}`} aria-disabled={!c.up}
                onClick={() => { if (!c.up) { setDown(c.label); return; } setDown(null); setError(""); patch({ machine: c.name, card: null, tile: null, query: "" }); }}>
                {c.label}
              </button>
            ))}
          </div>
          {down ? (
            <div class="hint" role="status" data-testid="down">
              {down} is not connected. <a href={hrefOf({ name: "machines" })}>Open Machines</a>
            </div>
          ) : null}
          <input class="ns-search" type="search" value={f.query} placeholder="Search projects, or paste a folder" aria-label="Search projects" autocapitalize="off" autocorrect="off" spellcheck={false}
            onInput={(e) => patch({ query: (e.target as HTMLInputElement).value })} />
          {options.state === "ok" && !ez ? <div class="hint">{f.machine ? "Showing open and recent spaces." : "ez is not installed here: showing open and recent spaces."}</div> : null}
          {options.state === "loading" || (query && projects.state === "loading" && f.machine === null) ? <div class="hint" role="status">Loading your projects…</div> : null}
          {options.state === "failed" ? <div class="error" role="alert">{options.error}</div> : null}
          <div class="ns-cards">
            {cards.map((c) => (
              <div key={c.path} class="ns-card">
                <button type="button" class="ns-card-main" disabled={!!busy} onClick={() => void pick(c)}>
                  <span class="ns-card-name">{c.name}{c.branch ? <span class="ns-card-branch"> {c.branch}</span> : null}</span>
                  <span class="ns-card-path">{tilde(c.path, home)}</span>
                  {c.tags.length ? <span class="ns-tags">{c.tags.map((t) => <span key={t} class="ns-tag">{t}</span>)}</span> : null}
                </button>
                <button type="button" class="btn ns-start" disabled={!!busy} aria-label={`Start ${c.name}`} onClick={() => void create(c, {}, "Creating…")}>Start ▸</button>
              </div>
            ))}
          </div>
          {options.state === "ok" && !cards.length ? <div class="hint">Nothing found. Paste a folder's full path.</div> : null}
          {busy ? <div class="hint" role="status">{busy}</div> : null}
          {error ? <div class="error" role="alert">{error}</div> : null}
        </div>
      ) : null}

      {f.step === 3 && f.card ? <Step3 card={f.card} tile={tile} ez={ez && f.machine === null} flowState={f} busy={busy} error={error} token={token}
        onCreate={(card, o, text) => void create(card, o, text)} /> : null}
    </div>
  );
}

function Step3({ card, tile, ez, flowState: f, busy, error, token, onCreate }: {
  card: Card; tile: Tile; ez: boolean; flowState: Flow; busy: string; error: string; token: string;
  onCreate(card: Card, o: { branch?: string; name?: string; tab?: string }, busy: string): void;
}) {
  const { host } = useServices();
  const [more, setMore] = useState(false);
  const branches = useLoad<{ branches: BranchRow[] }>(`b:${card.repo ?? ""}`, ez && card.repo ? () => host.api.branches(token, card.repo!) : null);
  const rows = branches.state === "ok" ? branches.data.branches.slice(0, 10) : [];
  const suggested = suggestBranch(new Date(), rows.map((r) => r.name)) as string;
  const branch = f.branch ?? suggested;
  const bad = f.newBranch ? (branchError(branch) as string | null) : null;
  const row = f.newBranch ? branches.state === "ok" ? branches.data.branches.find((r) => r.name === branch.trim()) : undefined : undefined;
  const existing = !!row && (row.open || !!row.checkout);
  const from = card.default_branch || card.branch || "main";
  const label = !f.newBranch ? "Create space" : existing ? "Open branch in a space" : "Create branch and space";
  const busyText = !f.newBranch ? "Creating…" : existing ? "Starting the branch…" : !card.repo && !row ? "Adding the project…" : "Making the branch…";
  /** What Create does with a chosen "continue one" branch, as a sentence (ux-spec 7.15). */
  const tip = (r: BranchRow | undefined) => !r ? "" : r.open ? "This branch already has a space. Create shows it."
    : r.checkout ? "This branch already has a folder. Create opens a space there." : r.origin ? "This branch is on origin. Create makes a folder for it and opens a space." : "";
  const chosen = f.newBranch && branches.state === "ok" ? branches.data.branches.find((r) => r.name === branch.trim()) : undefined;
  const mark = (r: BranchRow) => (r.open ? "open" : r.checkout ? "has a folder" : r.origin ? "on origin" : "");

  return (
    <form class="form" onSubmit={(e) => { e.preventDefault(); if (!bad && !busy) onCreate(card, { ...(f.newBranch ? { branch: branch.trim() } : {}), ...(f.name.trim() ? { name: f.name.trim() } : {}), ...(f.tab.trim() ? { tab: f.tab.trim() } : {}) }, busyText); }}>
      <div class="ns-summary"><strong>{tile.name}</strong> in <span class="mono">{card.name}</span>{card.branch ? <span> · {card.branch}</span> : null}</div>
      {ez ? (
        <>
          <label class="ns-switch">
            <input type="checkbox" role="switch" checked={f.newBranch} onChange={(e) => patch({ newBranch: (e.target as HTMLInputElement).checked })} />
            <span>Work on a new branch</span>
          </label>
          <div class="hint">Makes a separate copy of the project for this branch, so other work is not disturbed.{!card.repo ? " The project is added to ez's list." : ""}</div>
        </>
      ) : (
        <div class="hint">New branches are made on this computer, with ez.</div>
      )}
      {f.newBranch ? (
        <>
          <label class="field">
            <span>Branch <span class="hint">from {from}</span></span>
            <input class="mono" value={branch} aria-label="Branch" aria-invalid={bad ? "true" : undefined} autocapitalize="off" autocorrect="off" spellcheck={false}
              onInput={(e) => patch({ branch: (e.target as HTMLInputElement).value })} />
            {bad ? <span class="sp-error" role="alert">{bad}</span> : null}
          </label>
          {!bad && tip(chosen) ? <p class="ns-tip" data-testid="branch-tip">{tip(chosen)}</p> : null}
          {rows.length ? (
            <div class="field">
              <span>Or continue one</span>
              <div class="chips" aria-label="Recent branches">
                {rows.map((r) => (
                  <button type="button" key={r.name} class={`chip mono ${r.name === branch.trim() ? "on" : ""}`} onClick={() => patch({ branch: r.name })}>
                    {r.name}{mark(r) ? <small> {mark(r)}</small> : null}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
      <button type="button" class="link-btn" aria-expanded={more} onClick={() => setMore(!more)}>More options</button>
      {more ? (
        <>
          <label class="field"><span>Space name</span>
            <input value={f.name} placeholder={`empty: ${card.name}`} aria-label="Space name" onInput={(e) => patch({ name: (e.target as HTMLInputElement).value })} /></label>
          <label class="field"><span>First tab's name</span>
            <input value={f.tab} aria-label="First tab name" onInput={(e) => patch({ tab: (e.target as HTMLInputElement).value })} /></label>
        </>
      ) : null}
      {error ? <div class="error" role="alert">{error}</div> : null}
      <button class="btn primary block" type="submit" disabled={!!bad || !!busy}>{busy ? busy : label}</button>
    </form>
  );
}
