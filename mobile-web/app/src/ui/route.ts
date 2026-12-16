/** Hash routes (design D6: no router library). */

export type Route =
  | { name: "agents" }
  | { name: "terminal"; machineId: string; address: string }
  | { name: "web"; machineId: string; blockId: string }
  | { name: "spaces" }
  | { name: "new" }
  | { name: "machines" }
  | { name: "add-machine" }
  | { name: "welcome" }
  | { name: "pair" }
  | { name: "settings" };

/** Parses `location.hash`; anything unknown is the Agents screen. */
export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, "").replace(/^\/+/, "");
  const parts = path.split("/").filter((p) => p !== "");
  const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  if (parts[0] === "t" && parts.length === 3) return { name: "terminal", machineId: dec(parts[1]), address: dec(parts[2]) };
  if (parts[0] === "w" && parts.length === 3) return { name: "web", machineId: dec(parts[1]), blockId: dec(parts[2]) };
  if (parts[0] === "spaces" && parts.length === 1) return { name: "spaces" };
  if (parts[0] === "new" && parts.length === 1) return { name: "new" };
  if (parts[0] === "machines" && parts.length === 1) return { name: "machines" };
  if (parts[0] === "machines" && parts[1] === "add" && parts.length === 2) return { name: "add-machine" };
  if (parts[0] === "welcome" && parts.length === 1) return { name: "welcome" };
  if (parts[0] === "pair" && parts.length === 1) return { name: "pair" };
  if (parts[0] === "settings" && parts.length === 1) return { name: "settings" };
  return { name: "agents" };
}

/** The hash for a route (`#/...`). Address segments are encoded, so "vps/t3" stays one segment. */
export function hrefOf(r: Route): string {
  switch (r.name) {
    case "agents": return "#/";
    case "terminal": return `#/t/${encodeURIComponent(r.machineId)}/${encodeURIComponent(r.address)}`;
    case "web": return `#/w/${encodeURIComponent(r.machineId)}/${encodeURIComponent(r.blockId)}`;
    case "spaces": return "#/spaces";
    case "new": return "#/new";
    case "machines": return "#/machines";
    case "add-machine": return "#/machines/add";
    case "welcome": return "#/welcome";
    case "pair": return "#/pair";
    case "settings": return "#/settings";
  }
}

export const terminalHref = (machineId: string, address: string) => hrefOf({ name: "terminal", machineId, address });

export const webHref = (machineId: string, blockId: string) => hrefOf({ name: "web", machineId, blockId });

export function navigate(r: Route | string, replace = false): void {
  const h = typeof r === "string" ? r : hrefOf(r);
  if (replace) history.replaceState(null, "", h);
  if (replace || location.hash === h) window.dispatchEvent(new HashChangeEvent("hashchange"));
  if (!replace) location.hash = h;
}

/** The screens with the bottom tab bar. */
export function isTopLevel(r: Route): boolean {
  return r.name === "agents" || r.name === "spaces" || r.name === "machines" || r.name === "new";
}
