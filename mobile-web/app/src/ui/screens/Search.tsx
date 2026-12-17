import { useState } from "preact/hooks";
import { searchOpen, type OpenResult, type SearchMachine } from "../../model/open-search";
import { Icon, StatusMark } from "../components";
import { useSubscription } from "../hooks";
import { hrefOf, terminalHref, webHref } from "../route";
import { useServices } from "../services";

/** Where tapping a result goes. */
export function resultHref(r: OpenResult): string {
  if (r.kind === "agent" || r.kind === "terminal") return terminalHref(r.machineId, r.address!);
  if (r.kind === "web") return webHref(r.machineId, r.webId!);
  return hrefOf({ name: "space", machineId: r.machineId, spaceId: r.space! });
}

/**
 * Search: "Open now" finds spaces, tabs, terminals and web panes on every connected machine (the old
 * Spaces find box). "Past chats" is offered by the host's fr search and is off until the host answers.
 */
export function SearchScreen() {
  const { machines, host } = useServices();
  useSubscription(machines);
  useSubscription(host.pairing);
  const [query, setQuery] = useState("");
  const side = "open";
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
        <button role="tab" class={`seg-item ${side === "open" ? "on" : ""}`} aria-selected={side === "open"}>
          Open now{typed ? ` · ${results.length}` : ""}
        </button>
        <button role="tab" class="seg-item" aria-selected={false} disabled title="Needs your computer's Herdr host">Past chats</button>
      </div>
      {!sessions.length ? (
        <div class="empty"><div class="big">No machine is connected</div></div>
      ) : !typed ? (
        <div class="empty"><div class="big">Find something that is open</div><div>Spaces, tabs, terminals and web panes on {sessions.length === 1 ? sessions[0]!.config.name : "your machines"}.</div></div>
      ) : !results.length ? (
        <div class="empty"><div class="big">Nothing matches.</div></div>
      ) : (
        <ul class="search-results">
          {results.map((r) => (
            <li key={r.key}>
              <a class="result" href={resultHref(r)}>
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
