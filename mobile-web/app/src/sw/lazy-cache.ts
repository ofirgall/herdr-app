/**
 * The embedded conversation's lazy chunks (Mermaid, the diagram parsers, KaTeX...): the build lists them in
 * `lazy-assets.json` and keeps them out of the install-time precache, so installing the app stays quick. The page
 * asks the worker to fetch them once it is idle (`LAZY_MESSAGE`), and the worker then serves them from this cache.
 * Free of the worker globals so tests can drive it.
 */

export const LAZY_MESSAGE = "herdr-precache-lazy";
export const LAZY_CACHE = "herdr-embed-lazy-v1";
export const LAZY_LIST = "lazy-assets.json";

export interface LazyCaches {
  open(name: string): Promise<LazyCache>;
}
export interface LazyCache {
  keys(): Promise<readonly { url: string }[]>;
  match(req: Request | string): Promise<Response | undefined>;
  add(req: Request | string): Promise<void>;
  delete(req: Request | string): Promise<boolean>;
}
export interface LazyDeps {
  fetch(input: string, init?: RequestInit): Promise<Response>;
  caches: LazyCaches;
  /** The worker's scope URL: the list and the files are relative to it. */
  scope: string;
}

/** Fetches the listed files that are not cached yet, one at a time, and drops cached ones no longer listed. */
export async function cacheLazyAssets(d: LazyDeps): Promise<{ added: number; removed: number; failed: boolean }> {
  const res = await d.fetch(new URL(LAZY_LIST, d.scope).href, { cache: "no-store" });
  if (!res.ok) return { added: 0, removed: 0, failed: true };
  const list = (await res.json()) as { files?: unknown };
  const files = Array.isArray(list.files) ? list.files.filter((f): f is string => typeof f === "string") : [];
  const urls = new Set(files.map((f) => new URL(f, d.scope).href));
  const cache = await d.caches.open(LAZY_CACHE);
  const have = new Set((await cache.keys()).map((r) => r.url));
  let removed = 0;
  for (const u of have) if (!urls.has(u)) { await cache.delete(u); removed++; }
  let added = 0;
  for (const u of urls) {
    if (have.has(u)) continue;
    try { await cache.add(u); added++; } catch { return { added, removed, failed: true }; } // offline: the next idle try continues
  }
  return { added, removed, failed: false };
}

/** A cached lazy file for a request, if there is one. */
export async function lazyMatch(d: Pick<LazyDeps, "caches">, req: Request): Promise<Response | undefined> {
  const cache = await d.caches.open(LAZY_CACHE);
  return cache.match(req);
}

/** In the page: once idle, ask the active worker to fetch the lazy chunks (not on a data-saver connection). */
export function requestLazyPrecache(o: {
  ready: Promise<{ active?: { postMessage(m: unknown): void } | null }>;
  idle?: (cb: () => void) => void;
  saveData?: boolean;
}): void {
  if (o.saveData) return;
  const idle = o.idle ?? ((cb) => (typeof requestIdleCallback === "function" ? requestIdleCallback(cb, { timeout: 10_000 }) : setTimeout(cb, 3000)));
  idle(() => { void o.ready.then((r) => r.active?.postMessage({ type: LAZY_MESSAGE }), () => undefined); });
}
