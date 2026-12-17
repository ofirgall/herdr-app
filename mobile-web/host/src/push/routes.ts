import type { Host } from "../host.ts";
import { HttpError, type ApiRequest } from "../router.ts";
import type { VapidKeys } from "./keys.ts";
import type { Notifier } from "./notifier.ts";
import type { PushStore } from "./store.ts";

const bool = (v: unknown, name: string): boolean | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw new HttpError(400, `${name} must be true or false`);
  return v;
};

const str = (v: unknown, name: string): string => {
  if (typeof v !== "string" || !v) throw new HttpError(400, `${name} is required`);
  return v;
};

function deviceOf(req: ApiRequest): string {
  if (!req.device) throw new HttpError(401, "unauthorized");
  return req.device.id;
}

/** `/api/push/*` (device auth). */
export function addPushRoutes(host: Host, keys: VapidKeys, store: PushStore, notifier: Notifier): void {
  const r = host.http.router;
  r.add("GET", "/api/push/key", () => ({ publicKey: keys.get().publicKey }), { auth: "device" });

  r.add("POST", "/api/push/subscribe", (req) => {
    const id = deviceOf(req);
    const b = (req.body ?? {}) as any;
    const s = b.subscription;
    if (!s || typeof s.endpoint !== "string" || !/^https?:\/\//.test(s.endpoint) || typeof s.keys?.p256dh !== "string" || typeof s.keys?.auth !== "string") {
      throw new HttpError(400, "subscription must be {endpoint, keys: {p256dh, auth}}");
    }
    const ua = typeof b.userAgent === "string" ? b.userAgent.slice(0, 300) : "";
    store.subscribe(id, s, ua);
    return { ok: true };
  }, { auth: "device" });

  r.add("POST", "/api/push/unsubscribe", (req) => {
    const id = deviceOf(req);
    const endpoint = str((req.body as any)?.endpoint, "endpoint");
    return { ok: true, removed: store.unsubscribe(id, endpoint) };
  }, { auth: "device" });

  r.add("GET", "/api/push/prefs", (req) => store.prefs(deviceOf(req)), { auth: "device" });

  r.add("PUT", "/api/push/prefs", (req) => {
    const id = deviceOf(req);
    const b = (req.body ?? {}) as any;
    const change = { needsYou: bool(b.needsYou, "needsYou"), finished: bool(b.finished, "finished"), hideText: bool(b.hideText, "hideText"), commandDone: bool(b.commandDone, "commandDone"), ezJobs: bool(b.ezJobs, "ezJobs") };
    return store.setPrefs(id, Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined)));
  }, { auth: "device" });

  r.add("GET", "/api/push/badge", (req) => ({ count: notifier.badgeFor(store.prefs(deviceOf(req))) }), { auth: "device" });
}
