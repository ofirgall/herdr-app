/** `@web` blocks of a machine's `herdr-app` layout document (src/webview.rs: `{"mod": "@web", "props": {"url": ...}}`). */

/** Every `@web` block's url under `value`, wherever it sits (splits, stacks, floating). */
export function webUrls(value: unknown): string[] {
  const out: string[] = [];
  const walk = (n: unknown, depth: number): void => {
    if (!n || typeof n !== "object" || depth > 64) return;
    if (Array.isArray(n)) { for (const c of n) walk(c, depth + 1); return; }
    const o = n as Record<string, unknown>;
    const content = o.content as { mod?: unknown; props?: { url?: unknown } } | undefined;
    if (content && typeof content === "object" && content.mod === "@web" && typeof content.props?.url === "string") out.push(content.props.url);
    for (const v of Object.values(o)) if (v && typeof v === "object") walk(v, depth + 1);
  };
  walk(value, 0);
  return out;
}

/** The same page by two spellings (`http://localhost:5174` and `http://localhost:5174/`). */
export function sameUrl(a: string, b: string): boolean {
  if (a === b) return true;
  try { return new URL(a).href === new URL(b).href; } catch { return false; }
}

export interface Target {
  /** What to dial: `localhost`, `127.0.0.1` or `::1`. */
  host: string;
  port: number;
  /** The url's authority as the page names it (`localhost:5174`), what the server expects in Host. */
  authority: string;
  /** Path and query, as the app's ticket carries them. */
  pathAndQuery: string;
}

/** A loopback http URL, or why not. Only `localhost`, `127.0.0.1` and `[::1]` are ever proxied. */
export function loopbackTarget(raw: string): Target | { error: string } {
  let u: URL;
  try { u = new URL(raw); } catch { return { error: "not a URL" }; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { error: "only http pages can be opened" };
  const hostname = u.hostname.toLowerCase();
  if (hostname !== "localhost" && hostname !== "127.0.0.1" && hostname !== "[::1]") return { error: "only pages on localhost, 127.0.0.1 or [::1] can be opened" };
  if (u.protocol === "https:") return { error: "https pages on localhost are not supported" };
  const port = u.port ? Number(u.port) : 80;
  return { host: hostname === "[::1]" ? "::1" : hostname, port, authority: u.host, pathAndQuery: `${u.pathname}${u.search}` };
}
