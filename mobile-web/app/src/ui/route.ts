/** Hash routes (design D6: no router library). */

/** What a card search is limited to: one machine's repos (git keys) and their display names. */
export interface SearchScope { machine: string; repos: string[]; names: string[] }

/** `scope=` of the search route: a JSON `[machine, repos, names]`, or undefined when it is unusable. */
function parseScope(raw: string | null): SearchScope | undefined {
  if (!raw) return undefined;
  try {
    const [machine, repos, names] = JSON.parse(raw) as [unknown, unknown, unknown];
    const list = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);
    const r = list(repos);
    if (typeof machine !== "string" || !machine || !r.length) return undefined;
    return { machine, repos: r, names: list(names) };
  } catch { return undefined; }
}

export type Route =
  /** The Chats tab: the start tab (`#/`, an empty hash). */
  | { name: "chats" }
  /** The Inbox (`#/inbox`). */
  | { name: "agents" }
  | { name: "terminal"; machineId: string; address: string }
  /** An agent's conversation (`#/c/<machine>/<address>[?ask=<id>]`); `ask` opens that ask's form. */
  | { name: "conversation"; machineId: string; address: string; ask?: string }
  | { name: "web"; machineId: string; blockId: string }
  /** `focus`: an agent to scroll to and flash ("Show in Spaces"). */
  | { name: "spaces"; focus?: { machineId: string; address: string } }
  | { name: "prs" }
  /** `chats`: open on the Past chats tab (the New sheet's "Resume a past chat"). `scope`: Past chats limited to a Chats card (its machine, repo keys and names). */
  | { name: "search"; chats?: boolean; scope?: SearchScope }
  /** One space's screen: its tabs, terminals and web panes. */
  | { name: "space"; machineId: string; spaceId: string }
  /** The Spaces tree rooted at one space. */
  | { name: "tree"; machineId: string; spaceId: string }
  | { name: "arrange" }
  /** A past chat; `machineId` is "" for this computer (`#/chat/<id>`). */
  | { name: "chat"; machineId: string; id: string }
  /** New space flow. `machineId` + `on` preset the machine (`on`: a machine its core reaches), `group` the group the new space joins on the phone, `folder` the "here" card. */
  | { name: "new-space"; machineId?: string; on?: string; group?: string; folder?: string }
  | { name: "new" }
  | { name: "machines" }
  | { name: "add-machine" }
  | { name: "welcome" }
  | { name: "pair" }
  | { name: "settings" };

/** Parses `location.hash`; an empty or unknown hash is the Chats tab (the app opens there). */
export function parseRoute(hash: string): Route {
  const [pathPart = "", query = ""] = hash.replace(/^#/, "").split("?", 2) as [string?, string?];
  const path = pathPart.replace(/^\/+/, "");
  const parts = path.split("/").filter((p) => p !== "");
  const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  if ((parts[0] === "inbox" || parts[0] === "agents") && parts.length === 1) return { name: "agents" };
  if (parts[0] === "chats" && parts.length === 1) return { name: "chats" };
  if (parts[0] === "t" && parts.length === 3) return { name: "terminal", machineId: dec(parts[1]), address: dec(parts[2]) };
  if (parts[0] === "c" && parts.length === 3) {
    const ask = new URLSearchParams(query).get("ask") || undefined;
    return { name: "conversation", machineId: dec(parts[1]), address: dec(parts[2]), ...(ask ? { ask } : {}) };
  }
  if (parts[0] === "w" && parts.length === 3) return { name: "web", machineId: dec(parts[1]), blockId: dec(parts[2]) };
  if (parts[0] === "spaces" && parts.length === 1) {
    // Raw (still encoded) so the "/" between the two parts is told apart from encoded ones inside them.
    const f = /(?:^|&)focus=([^&]*)/.exec(query)?.[1];
    const slash = f ? f.indexOf("/") : -1;
    if (f && slash > 0 && slash < f.length - 1) return { name: "spaces", focus: { machineId: dec(f.slice(0, slash)), address: dec(f.slice(slash + 1)) } };
    return { name: "spaces" };
  }
  if (parts[0] === "spaces" && parts.length === 3) return { name: "tree", machineId: dec(parts[1]), spaceId: dec(parts[2]) };
  if (parts[0] === "space" && parts.length === 3) return { name: "space", machineId: dec(parts[1]), spaceId: dec(parts[2]) };
  if (parts[0] === "prs" && parts.length === 1) return { name: "prs" };
  if (parts[0] === "search" && parts.length === 1) {
    if (!/(?:^|&)chats=1(?:&|$)/.test(query)) return { name: "search" };
    const scope = parseScope(new URLSearchParams(query).get("scope"));
    return { name: "search", chats: true, ...(scope ? { scope } : {}) };
  }
  if (parts[0] === "arrange" && parts.length === 1) return { name: "arrange" };
  if (parts[0] === "chat" && parts.length === 3) return { name: "chat", machineId: dec(parts[1]), id: dec(parts[2]) };
  if (parts[0] === "chat" && parts.length === 2) return { name: "chat", machineId: "", id: dec(parts[1]) };
  if (parts[0] === "new-space" && parts.length === 1) {
    const q = new URLSearchParams(query);
    const get = (k: string) => q.get(k) || undefined;
    const [machineId, on, group, folder] = [get("m"), get("on"), get("group"), get("folder")];
    return { name: "new-space", ...(machineId ? { machineId } : {}), ...(on ? { on } : {}), ...(group ? { group } : {}), ...(folder ? { folder } : {}) };
  }
  if (parts[0] === "new" && parts.length === 1) return { name: "new" };
  if (parts[0] === "machines" && parts.length === 1) return { name: "machines" };
  if (parts[0] === "machines" && parts[1] === "add" && parts.length === 2) return { name: "add-machine" };
  if (parts[0] === "welcome" && parts.length === 1) return { name: "welcome" };
  if (parts[0] === "pair" && parts.length === 1) return { name: "pair" };
  if (parts[0] === "settings" && parts.length === 1) return { name: "settings" };
  return { name: "chats" };
}

/** The hash for a route (`#/...`). Address segments are encoded, so "vps/t3" stays one segment. */
export function hrefOf(r: Route): string {
  switch (r.name) {
    case "chats": return "#/";
    case "agents": return "#/inbox";
    case "terminal": return `#/t/${encodeURIComponent(r.machineId)}/${encodeURIComponent(r.address)}`;
    case "conversation": return `#/c/${encodeURIComponent(r.machineId)}/${encodeURIComponent(r.address)}${r.ask ? `?ask=${encodeURIComponent(r.ask)}` : ""}`;
    case "web": return `#/w/${encodeURIComponent(r.machineId)}/${encodeURIComponent(r.blockId)}`;
    case "spaces": return r.focus ? `#/spaces?focus=${encodeURIComponent(r.focus.machineId)}/${encodeURIComponent(r.focus.address)}` : "#/spaces";
    case "prs": return "#/prs";
    case "search": {
      if (!r.chats) return "#/search";
      return r.scope ? `#/search?chats=1&scope=${encodeURIComponent(JSON.stringify([r.scope.machine, r.scope.repos, r.scope.names]))}` : "#/search?chats=1";
    }
    case "space": return `#/space/${encodeURIComponent(r.machineId)}/${encodeURIComponent(r.spaceId)}`;
    case "tree": return `#/spaces/${encodeURIComponent(r.machineId)}/${encodeURIComponent(r.spaceId)}`;
    case "arrange": return "#/arrange";
    case "chat": return r.machineId ? `#/chat/${encodeURIComponent(r.machineId)}/${encodeURIComponent(r.id)}` : `#/chat/${encodeURIComponent(r.id)}`;
    case "new-space": {
      const q = new URLSearchParams();
      if (r.machineId) q.set("m", r.machineId);
      if (r.on) q.set("on", r.on);
      if (r.group) q.set("group", r.group);
      if (r.folder) q.set("folder", r.folder);
      const text = q.toString();
      return text ? `#/new-space?${text}` : "#/new-space";
    }
    case "new": return "#/new";
    case "machines": return "#/machines";
    case "add-machine": return "#/machines/add";
    case "welcome": return "#/welcome";
    case "pair": return "#/pair";
    case "settings": return "#/settings";
  }
}

export const terminalHref = (machineId: string, address: string) => hrefOf({ name: "terminal", machineId, address });

export const conversationHref = (machineId: string, address: string, ask?: string) => hrefOf({ name: "conversation", machineId, address, ...(ask ? { ask } : {}) });

export const webHref = (machineId: string, blockId: string) => hrefOf({ name: "web", machineId, blockId });

export function navigate(r: Route | string, replace = false): void {
  const h = typeof r === "string" ? r : hrefOf(r);
  if (replace) history.replaceState(null, "", h);
  if (replace || location.hash === h) window.dispatchEvent(new HashChangeEvent("hashchange"));
  if (!replace) location.hash = h;
}

/** The screens with the bottom tab bar. */
export function isTopLevel(r: Route): boolean {
  return r.name === "chats" || r.name === "agents" || r.name === "spaces" || r.name === "prs" || r.name === "search";
}

/** "Show in Spaces": the Spaces tree scrolled to this agent. */
export const showInSpacesHref = (machineId: string, address: string) => hrefOf({ name: "spaces", focus: { machineId, address } });
