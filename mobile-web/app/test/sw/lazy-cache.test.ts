import { describe, expect, it, vi } from "vitest";
import { LAZY_CACHE, LAZY_LIST, LAZY_MESSAGE, cacheLazyAssets, lazyMatch, requestLazyPrecache, type LazyCache } from "../../src/sw/lazy-cache";

const SCOPE = "https://studio.ts.net/";

function fakeCaches(initial: string[] = []) {
  const stored = new Map<string, string>(initial.map((u) => [u, "body"]));
  const cache: LazyCache = {
    keys: async () => [...stored.keys()].map((url) => ({ url })),
    match: async (r) => (stored.has(typeof r === "string" ? r : r.url) ? new Response("hit") : undefined),
    add: async (r) => { stored.set(typeof r === "string" ? r : r.url, "body"); },
    delete: async (r) => stored.delete(typeof r === "string" ? r : r.url),
  };
  const open = vi.fn(async (_n: string) => cache);
  return { stored, caches: { open }, open };
}

const list = (files: unknown, ok = true) => vi.fn(async (_u: string) => new Response(JSON.stringify({ files }), { status: ok ? 200 : 404 }));

describe("the embed's lazy chunks", () => {
  it("fetches what is listed and not cached yet, and drops cached files no longer listed", async () => {
    const c = fakeCaches([`${SCOPE}assets/a.js`, `${SCOPE}assets/old.js`]);
    const fetch = list(["assets/a.js", "assets/b.js"]);
    const r = await cacheLazyAssets({ fetch, caches: c.caches, scope: SCOPE });
    expect(fetch).toHaveBeenCalledWith(`${SCOPE}${LAZY_LIST}`, { cache: "no-store" });
    expect(c.open).toHaveBeenCalledWith(LAZY_CACHE);
    expect(r).toEqual({ added: 1, removed: 1, failed: false });
    expect([...c.stored.keys()].sort()).toEqual([`${SCOPE}assets/a.js`, `${SCOPE}assets/b.js`]);
  });

  it("stops quietly when offline or the list is missing, keeping what it has", async () => {
    const c = fakeCaches();
    expect((await cacheLazyAssets({ fetch: list([], false), caches: c.caches, scope: SCOPE })).failed).toBe(true);
    const flaky = { ...c.caches, open: async () => ({ ...(await c.caches.open("x")), add: async () => { throw new Error("offline"); } }) };
    expect(await cacheLazyAssets({ fetch: list(["assets/a.js"]), caches: flaky, scope: SCOPE })).toEqual({ added: 0, removed: 0, failed: true });
  });

  it("serves a cached file", async () => {
    const c = fakeCaches([`${SCOPE}assets/a.js`]);
    expect(await (await lazyMatch(c, new Request(`${SCOPE}assets/a.js`)))?.text()).toBe("hit");
    expect(await lazyMatch(c, new Request(`${SCOPE}assets/zzz.js`))).toBeUndefined();
  });

  it("the page asks the active worker once idle, and not on a data-saver connection", async () => {
    const postMessage = vi.fn();
    const idle = vi.fn((cb: () => void) => cb());
    requestLazyPrecache({ ready: Promise.resolve({ active: { postMessage } }), idle });
    await Promise.resolve(); await Promise.resolve();
    expect(postMessage).toHaveBeenCalledWith({ type: LAZY_MESSAGE });
    const quiet = vi.fn();
    requestLazyPrecache({ ready: Promise.resolve({ active: { postMessage: quiet } }), idle, saveData: true });
    await Promise.resolve();
    expect(quiet).not.toHaveBeenCalled();
  });
});
