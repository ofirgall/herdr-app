/** A scripted host for the sheet tests: the demo host (live snapshot, stream) with some routes replaced and every request recorded. */
import { demoHostFetch } from "../../src/demo/host";
import { HostApi, type FetchLike } from "../../src/host/api";
import { PairingStore } from "../../src/host/pairing";
import { MemoryStorage } from "./setup";

export interface Call { method: string; path: string; query: URLSearchParams; body: any }
/** A route answers a body (200), `[status, body]`, or undefined to fall through to the demo host. */
export type Route = (c: Call) => unknown | [number, unknown] | undefined;

export function scriptedHost(routes: Record<string, Route> = {}) {
  const calls: Call[] = [];
  const demo = demoHostFetch({ machines: () => [], excluded: () => [] });
  const fetch: FetchLike = async (input, init) => {
    const url = new URL(input, "http://host.test");
    const call: Call = { method: (init?.method ?? "GET").toUpperCase(), path: url.pathname, query: url.searchParams, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    const route = routes[`${call.method} ${call.path}`];
    const out = route?.(call);
    if (out === undefined) return demo(input, init);
    calls.push(call);
    const [status, body] = Array.isArray(out) && typeof out[0] === "number" ? (out as [number, unknown]) : [200, out];
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  const pairing = new PairingStore(new MemoryStorage());
  pairing.set({ token: "demo-x", device: { name: "p", fingerprint: "f" }, computer: "mbp", pairedAt: "", excluded: [] });
  return { api: new HostApi(fetch), pairing, calls };
}
