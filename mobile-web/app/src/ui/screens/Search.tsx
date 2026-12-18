import { useEffect, useRef, useState } from "preact/hooks";
import { SCOPE_REPOS, facets, mergeMachines, shortDirectories } from "@herdr/agent-model/fr.js";
import type { ChatRow } from "../../host/api";
import { searchOpen, type OpenResult, type SearchMachine } from "../../model/open-search";
import { Icon, StatusMark } from "../components";
import { useSubscription } from "../hooks";
import { hrefOf, parseRoute, terminalHref, webHref, type SearchScope } from "../route";
import { useServices } from "../services";
import { useAgentLinks } from "../open-agent";
import { AGENT_COLORS } from "../theme";
import { featureOf, factsOf, useFeature, useHostData } from "../use-host";
import { ago, atOf, failureText, homeOf, lastSearch, messageCount, rememberRows } from "../past-chats";
import { openResumeSheet } from "../sheets/ResumeSheet";

/** Where tapping a result goes. */
export function resultHref(r: OpenResult, agentHref: (machineId: string, address: string) => string = terminalHref): string {
  if (r.kind === "agent" || r.kind === "terminal") return agentHref(r.machineId, r.address!);
  if (r.kind === "web") return webHref(r.machineId, r.webId!);
  return hrefOf({ name: "space", machineId: r.machineId, spaceId: r.space! });
}

/**
 * Search: "Open now" finds spaces, tabs, terminals and web panes on every connected machine (the old
 * Spaces find box). "Past chats" is offered by the host's fr search and is off until the host answers.
 */
export function SearchScreen() {
  const { machines, host } = useServices();
  const links = useAgentLinks();
  useSubscription(machines);
  useSubscription(host.pairing);
  const [query, setQuery] = useState("");
  const wantsPast = () => { const r = parseRoute(location.hash); return r.name === "search" && !!r.chats; };
  const [side, setSide] = useState<"open" | "past">(() => (wantsPast() ? "past" : "open"));
  // `#/search?chats=1` (the New sheet's "Resume a past chat") opens on Past chats, also when already on Search.
  useEffect(() => {
    const on = () => { if (wantsPast()) setSide("past"); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const fr = useFeature("fr");
  const pastOn = fr.available;
  const showing = pastOn ? side : "open";
  // A card's search (`#/search?chats=1&scope=…`): the chip limits Past chats to that card until it is removed.
  const routeScope = () => { const r = parseRoute(location.hash); return r.name === "search" ? r.scope ?? null : null; };
  const [scope, setScope] = useState<SearchScope | null>(routeScope);
  useEffect(() => {
    const on = () => { const s = routeScope(); if (s) setScope(s); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const removeScope = () => { setScope(null); history.replaceState(null, "", hrefOf({ name: "search", chats: true })); };
  const past = usePastChats(query, showing === "past", scope);
  const sessions = machines.list().filter((s) => s.state.status.kind === "connected");
  const hideText = !!host.pairing.get()?.prefs?.hideText;
  const input: SearchMachine[] = sessions.map((s) => ({
    id: s.config.id, name: s.config.name, layout: s.state.layout, terminals: s.state.terminals, rows: s.state.rows,
  }));
  const results = searchOpen(input, query, { hideText });
  const typed = query.trim() !== "";

  return (
    <div class="screen with-tabs search">
      <h1 class="screen-title">Search</h1>
      <div class="search-field">
        {Icon.search()}
        <input class="find" type="search" placeholder="Find a space, tab, terminal or web pane" aria-label="Search" autocapitalize="off" autocorrect="off"
          spellcheck={false} value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
      </div>
      <div class="seg" role="tablist" aria-label="Search in">
        <button role="tab" class={`seg-item ${showing === "open" ? "on" : ""}`} aria-selected={showing === "open"} onClick={() => setSide("open")}>
          Open now{typed ? ` · ${results.length}` : ""}
        </button>
        <button role="tab" class={`seg-item ${showing === "past" ? "on" : ""}`} aria-selected={showing === "past"} disabled={!pastOn} title={pastOn ? undefined : fr.reason}
          onClick={() => setSide("past")}>
          Past chats{showing === "past" && past.total !== null ? ` · ${past.total}` : ""}
        </button>
      </div>
      {!pastOn && fr.reason && <p class="seg-note muted">{fr.reason}</p>}
      {showing === "past" ? <PastChatsView past={past} query={query} hideText={hideText} scope={scope} removeScope={removeScope} /> : !sessions.length ? (
        <div class="empty"><div class="big">No machine is connected</div></div>
      ) : !typed ? (
        <div class="empty"><div class="big">Find something that is open</div><div>Spaces, tabs, terminals and web panes on {sessions.length === 1 ? sessions[0]!.config.name : "your machines"}.</div></div>
      ) : !results.length ? (
        <div class="empty"><div class="big">Nothing matches.</div></div>
      ) : (
        <ul class="search-results">
          {results.map((r) => (
            <li key={r.key}>
              <a class="result" href={resultHref(r, links.href)}>
                <StatusMark group={r.group} seed={r.key} />
                <span class="result-text">
                  <span class="result-name">{r.name}</span>
                  <span class="result-sub">{r.subtitle}</span>
                </span>
                <span class={`kind kind-${r.kind}`}>{r.kind}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** fr's keywords, listed under the results. */
export const FR_KEYWORDS = ["agent:", "dir:", "date:", "account:", "-term"];
export const DEBOUNCE_MS = 250;

interface MachineState {
  status: "searching" | "done" | "no-fr" | "not-connected" | "error";
  sessions: ChatRow[];
  total: number;
  /** The host's words for a missing fr, or the error line. */
  text?: string;
}

export interface PastChats {
  machines: string[];
  /** The machine filter (null: all). */
  machine: string | null;
  setMachine(m: string | null): void;
  agent: string | null;
  setAgent(a: string | null): void;
  account: string | null;
  setAccount(a: string | null): void;
  states: Record<string, MachineState>;
  /** Rows of every machine that answered, merged. */
  rows: ChatRow[];
  total: number | null;
  agents: string[];
  accounts: string[];
  loading: boolean;
  more: boolean;
  loadMore(): void;
}

/**
 * The Past chats search (design D16): one `GET /api/chats` per machine of the filter, all at once. A machine's
 * answer joins the merged list when it arrives; a newer query makes the answers of the old one unwelcome
 * (the host call has no abort, so they are dropped here).
 */
export function usePastChats(query: string, active: boolean, cardScope: SearchScope | null = null): PastChats {
  const { host } = useServices();
  const data = useHostData();
  const facts = factsOf(data);
  const known = Object.keys(facts?.machineTools ?? {});
  // A card's scope is one machine's: only that machine is asked, with the scope.
  const names = cardScope ? known.filter((m) => m === cardScope.machine) : known;
  const [machine, setMachine] = useState<string | null>(null);
  const [agent, setAgent] = useState<string | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [states, setStates] = useState<Record<string, MachineState>>({});
  const gen = useRef(0);
  const seen = useRef<{ agents: string[]; accounts: string[] }>({ agents: [], accounts: [] });
  const [, bump] = useState(0);
  const scope = machine && names.includes(machine) ? [machine] : names;
  // Which machines can be asked: connected and fr ok. The others get a state without a request.
  const askable = scope.filter((m) => featureOf("fr", facts, m).available);
  const askKey = askable.join("\0");

  const run = (target: string[], more: boolean) => {
    const token = host.pairing.get()?.token;
    const n = more ? gen.current : ++gen.current;
    if (!token) return;
    const q = query.trim();
    lastSearch.q = q; lastSearch.agent = agent; lastSearch.account = account;
    if (!more && !agent && !account) seen.current = { agents: [], accounts: [] };
    for (const m of target) {
      const from = more ? states[m]?.sessions.length ?? 0 : 0;
      setStates((s) => ({ ...s, [m]: { status: "searching", sessions: more ? s[m]?.sessions ?? [] : [], total: more ? s[m]?.total ?? 0 : 0 } }));
      void host.api.chats(token, { machine: m, q, ...(agent ? { agent } : {}), ...(account ? { account } : {}), ...(from ? { offset: from } : {}), ...(cardScope ? { scope: { repos: cardScope.repos, names: cardScope.names } } : {}) }).then((res) => {
        if (n !== gen.current) return;
        if (res.ok) {
          const rows = res.data.sessions;
          rememberRows(rows, { q, agent, account }, from);
          const f = facets(rows) as { agents: string[]; accounts: string[] };
          seen.current = {
            agents: [...new Set([...seen.current.agents, ...f.agents])],
            accounts: [...new Set([...seen.current.accounts, ...f.accounts])],
          };
          setStates((s) => ({ ...s, [m]: { status: "done", sessions: [...(more ? s[m]?.sessions ?? [] : []), ...rows], total: res.data.total } }));
        } else {
          const status: MachineState["status"] = res.status === 503 && res.what === "fr" ? "no-fr" : res.status === 503 && res.what === "machine" ? "not-connected" : "error";
          setStates((s) => ({ ...s, [m]: { status, sessions: more ? s[m]?.sessions ?? [] : [], total: more ? s[m]?.total ?? 0 : 0, text: failureText(res, m) } }));
        }
        bump((x) => x + 1);
      });
    }
  };

  useEffect(() => {
    if (!active || !askable.length) return;
    const t = setTimeout(() => run(askable, false), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [active, query.trim(), agent, account, askKey, cardScope?.machine, cardScope?.repos.join("\0")]);
  // Leaving the tab (or the screen) drops what is in flight.
  useEffect(() => () => { gen.current++; }, []);

  const unaskable: Record<string, MachineState> = {};
  for (const m of names) {
    const f = featureOf("fr", facts, m);
    const reach = facts?.machineTools?.[m]?.reachable;
    if (!f.available) unaskable[m] = { status: reach === false ? "not-connected" : "no-fr", sessions: [], total: 0, text: f.reason };
  }
  const all: Record<string, MachineState> = {};
  for (const m of names) all[m] = unaskable[m] ?? states[m] ?? { status: "searching", sessions: [], total: 0 };

  const answered = scope.filter((m) => all[m]!.status === "done" || all[m]!.sessions.length);
  const merged = mergeMachines(answered.map((m) => ({ machine: m, sessions: all[m]!.sessions, total: all[m]!.total })), { query: query.trim() }) as { sessions: ChatRow[]; total: number };
  const loading = askable.some((m) => all[m]!.status === "searching");
  const moreM = askable.filter((m) => all[m]!.status === "done" && all[m]!.sessions.length < all[m]!.total);
  return {
    machines: names, machine: machine && names.includes(machine) ? machine : null, setMachine, agent, setAgent, account, setAccount,
    states: all, rows: merged.sessions, total: answered.length ? merged.total : null,
    agents: withSelected(seen.current.agents, agent), accounts: withSelected(seen.current.accounts, account),
    loading, more: moreM.length > 0 && !loading, loadMore: () => run(moreM, true),
  };
}

const withSelected = (list: string[], sel: string | null): string[] => (sel && !list.includes(sel) ? [...list, sel] : list);

const stateText = (s: MachineState): string =>
  s.status === "searching" ? "searching…" : s.status === "no-fr" ? "no fr" : s.status === "not-connected" ? "not connected" : s.status === "error" ? "error" : String(s.total);

/** The scope chip's words: the names (three at most), "+N" for the rest and for repos beyond the search cap. */
export function scopeLabel(scope: SearchScope): { text: string; extra: number } {
  const names = scope.repos.map((r, i) => scope.names[i] || r.split("/").filter(Boolean).pop() || r);
  const shown = names.slice(0, 3);
  return { text: shown.join(", "), extra: names.length - shown.length };
}

function PastChatsView({ past, query, hideText, scope, removeScope }: { past: PastChats; query: string; hideText: boolean; scope: SearchScope | null; removeScope(): void }) {
  const text = query.trim();
  const inScope = past.machine ? [past.machine] : past.machines;
  const hints = inScope.filter((m) => {
    const s = past.states[m]!;
    return s.status === "no-fr" || (s.status === "not-connected" && past.machine === m);
  });
  const errors = inScope.filter((m) => past.states[m]!.status === "error");
  const homes = new Map<string, string>();
  for (const m of past.machines) homes.set(m, homeOf((past.states[m]?.sessions ?? []).map((s) => s.directory)));
  const shorts = new Map<string, Map<string, string>>();
  for (const m of past.machines) {
    const dirs = (past.states[m]?.sessions ?? []).map((s) => s.directory).filter((d): d is string => !!d);
    shorts.set(m, shortDirectories(dirs, homes.get(m) ?? "") as Map<string, string>);
  }
  const showAccount = past.accounts.length > 1;
  return (
    <div class="past">
      {scope ? (() => {
        const l = scopeLabel(scope);
        const unsearched = Math.max(0, scope.repos.length - SCOPE_REPOS);
        return (
          <div class="chips" role="group" aria-label="Scope">
            <button class="chip on scope-chip" data-testid="scope-chip" aria-label={`Remove the ${l.text} scope`} title={unsearched ? `${unsearched} more repos are not searched` : undefined} onClick={removeScope}>
              {l.text}{l.extra ? ` +${l.extra}` : ""} <span aria-hidden="true">×</span>
            </button>
          </div>
        );
      })() : null}
      <div class="chips" role="group" aria-label="Machines">
        <button class={`chip ${past.machine === null ? "on" : ""}`} aria-pressed={past.machine === null} onClick={() => past.setMachine(null)}>all machines</button>
        {past.machines.map((m) => {
          const s = past.states[m]!;
          return (
            <button key={m} class={`chip machine-filter state-${s.status} ${past.machine === m ? "on" : ""}`} aria-pressed={past.machine === m} onClick={() => past.setMachine(m)}>
              {m}<span class="chip-state"> · {stateText(s)}</span>
            </button>
          );
        })}
      </div>
      {past.agents.length > 0 && (
        <div class="chips" role="group" aria-label="Agents">
          <button class={`chip ${past.agent === null ? "on" : ""}`} aria-pressed={past.agent === null} onClick={() => past.setAgent(null)}>all agents</button>
          {past.agents.map((a) => (
            <button key={a} class={`chip ${past.agent === a ? "on" : ""}`} aria-pressed={past.agent === a} style={{ "--agent": AGENT_COLORS[a] ?? "var(--accent)" }} onClick={() => past.setAgent(a)}>
              <span class="agent-dot" />{a}
            </button>
          ))}
        </div>
      )}
      {showAccount && (
        <div class="chips" role="group" aria-label="Accounts">
          <button class={`chip ${past.account === null ? "on" : ""}`} aria-pressed={past.account === null} onClick={() => past.setAccount(null)}>all accounts</button>
          {past.accounts.map((a) => (
            <button key={a} class={`chip ${past.account === a ? "on" : ""}`} aria-pressed={past.account === a} onClick={() => past.setAccount(a)}>{a}</button>
          ))}
        </div>
      )}
      {hints.map((m) => <p key={m} class="hint-line machine-hint">{past.states[m]!.text}</p>)}
      {errors.map((m) => <p key={m} class="hint-line error-line">{m}: {past.states[m]!.text}</p>)}
      {past.rows.length ? (
        <ul class="search-results chats">
          {past.rows.map((r) => <ChatResult key={`${r.machine}\0${r.id}`} row={r} short={shorts.get(r.machine)?.get(String(r.directory ?? "")) ?? ""} hideText={hideText} showAccount={showAccount} text={text} />)}
        </ul>
      ) : past.loading ? (
        <div class="empty"><div>loading…</div></div>
      ) : (
        !hints.length || inScope.some((m) => past.states[m]!.status === "done") ? <div class="empty"><div class="big">Nothing matches.</div></div> : null
      )}
      {past.more && <button class="btn block more" onClick={past.loadMore}>Show more</button>}
      {past.loading && past.rows.length > 0 && <p class="hint-line">loading…</p>}
      <p class="hint-line keywords">Search words: {FR_KEYWORDS.map((k) => <code key={k}>{k}</code>)}</p>
    </div>
  );
}

function ChatResult({ row, short, hideText, showAccount, text }: { row: ChatRow; short: string; hideText: boolean; showAccount: boolean; text: string }) {
  const color = AGENT_COLORS[String(row.agent ?? "")] ?? "var(--accent)";
  const links = useAgentLinks();
  const href = row.terminal ? links.href(row.machine, row.terminal) : hrefOf({ name: "chat", machineId: row.machine, id: row.id });
  const msgs = messageCount(row);
  const iso = atOf(row);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const start = () => { held.current = false; timer.current = setTimeout(() => { held.current = true; openResumeSheet({ machine: row.machine, id: row.id }); }, 500); };
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  return (
    <li>
      <a class="result chat-result" href={href} style={{ "--agent": color }} data-machine={row.machine}
        onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
        onClick={(e) => { if (held.current) { e.preventDefault(); held.current = false; } }}
        onContextMenu={(e) => { e.preventDefault(); stop(); held.current = true; openResumeSheet({ machine: row.machine, id: row.id }); }}>
        <span class="agent-bar" />
        <span class="result-text">
          <span class="chat-meta">
            <span class="machine-tag">{row.machine}</span>
            <span class="agent-name">{String(row.agent ?? "agent")}</span>
            {showAccount && row.account && <span class="account-tag">{row.account}</span>}
          </span>
          <span class="result-name">{hideText ? "(hidden)" : row.title || "(untitled)"}</span>
          <span class="result-sub">{[short, iso ? ago(iso) : ""].filter(Boolean).join(" · ")}</span>
          {text && row.snippet && !hideText && <span class="snippet">{String(row.snippet).replace(/\s+/g, " ").slice(0, 160)}</span>}
        </span>
        {row.terminal ? <span class="open-now">● open</span> : msgs !== null ? <span class="msgs">{msgs} msg</span> : null}
      </a>
    </li>
  );
}
