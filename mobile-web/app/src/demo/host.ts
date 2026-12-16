/**
 * Demo mode only: a stand-in for the Herdr host's HTTP API (pairing, machines, push prefs) and
 * for the browser's push side, so the onboarding, pairing and Settings screens can be looked at.
 *
 * Codes: DEMO-CODE pairs after 2 s; NOPE-NOPE is declined; FA11-FA11 fails on the computer;
 * 0000-0000 is expired; 9999-9999 is locked; anything else is a wrong code.
 * URL switches: `nohost` (no host answers), `standalone=0`, `ios=1`, `secure=0`, `perm=denied`.
 */
import type { FetchLike, HostMachine } from "../host/api";
import { formatCodeInput } from "../host/pairing";
import type { Platform } from "../host/platform";
import type { NotificationLike, PushDeps, RegistrationLike, SubscriptionLike } from "../host/push";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface DemoHostOptions {
  /** The machines `/api/machines` returns (changeable, to show a refresh). */
  machines: () => HostMachine[];
  excluded: () => { name: string; reason: string }[];
  /** No host answers (the app is "not served by a Herdr host"). */
  noHost?: boolean;
  /** How long the computer takes to answer the confirm. */
  confirmMs?: number;
}

interface Req { state: "waiting" | "declined" | "failed" | "paired" | "paired-collected"; at: number; outcome: "paired" | "declined" | "failed"; name: string; fingerprint: string }

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** `sha256(line)` as a fingerprint-looking string, so the computer side "shows" the same as the phone. */
async function fingerprintOfLine(line: string): Promise<string> {
  const blob = Uint8Array.from(atob(line.split(" ")[1] ?? ""), (c) => c.charCodeAt(0));
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", blob));
  return "SHA256:" + btoa(String.fromCharCode(...d)).replace(/=+$/, "");
}

export function demoHostFetch(o: DemoHostOptions): FetchLike {
  const reqs = new Map<string, Req>();
  let prefs = { needsYou: true, finished: false, hideText: false };
  const token = `demo-${Math.random().toString(36).slice(2)}`;
  return async (input, init) => {
    await sleep(150);
    const url = new URL(input, location.href);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const authed = () => /^Bearer demo-/.test(String((init?.headers as Record<string, string> | undefined)?.authorization ?? ""));
    if (o.noHost) return new Response("not found", { status: 404 });
    const p = url.pathname;
    if (p === "/api/health") return json(200, { ok: true });
    if (p === "/api/pair" && method === "POST") {
      const code = formatCodeInput(String(body.code ?? "")).code;
      const refuse = (status: number, reason: string, error: string) => json(status, { error }, { "X-Pair-Reason": reason });
      if (!code) return refuse(400, "invalid", "the code is 8 letters and digits, like ABCD-1234");
      if (code === "00000000") return refuse(410, "expired", "the code expired; run `herdr-mobile pair` again");
      if (code === "99999999") return refuse(429, "locked", "too many wrong codes; run `herdr-mobile pair` again");
      const outcome = code === "DEM0C0DE" ? "paired" : code === "N0PEN0PE" ? "declined" : code === "FA11FA11" ? "failed" : null;
      if (!outcome) return refuse(403, "wrong", "wrong code");
      const id = Math.random().toString(36).slice(2);
      reqs.set(id, { state: "waiting", at: Date.now(), outcome, name: String(body.deviceName || "phone"), fingerprint: await fingerprintOfLine(String(body.publicKeyLine ?? "")).catch(() => "SHA256:demo") });
      return json(202, { id });
    }
    const m = /^\/api\/pair\/([^/]+)$/.exec(p);
    if (m && method === "GET") {
      const r = reqs.get(decodeURIComponent(m[1]!));
      if (!r) return json(404, { error: "unknown pairing request" });
      if (r.state === "waiting" && Date.now() - r.at >= (o.confirmMs ?? 2000)) r.state = r.outcome;
      if (r.state === "paired") {
        r.state = "paired-collected";
        return json(200, { state: "paired", deviceToken: token, device: { name: r.name, fingerprint: r.fingerprint }, machines: o.machines(), excluded: o.excluded() });
      }
      if (r.state === "failed") return json(200, { state: "failed", error: "could not write ~/.ssh/authorized_keys" });
      return json(200, { state: r.state });
    }
    if (!authed()) return json(401, { error: "unauthorized" });
    if (p === "/api/machines") return json(200, { machines: o.machines(), excluded: o.excluded() });
    if (p === "/api/push/key") return json(200, { publicKey: "BDemoVapidKeyOnlyForTheDemoModeOfTheHerdrPhoneAppXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX" });
    if (p === "/api/push/subscribe" || p === "/api/push/unsubscribe") return json(200, { ok: true });
    if (p === "/api/push/prefs") {
      if (method === "PUT") prefs = { ...prefs, ...body };
      return json(200, prefs);
    }
    if (p === "/api/push/badge") return json(200, { count: 1 });
    return json(404, { error: "not found" });
  };
}

/** The demo's browser: platform flags from the URL, and a push side that only pretends. */
export function demoPlatformAndPush(q: URLSearchParams): { platform: Platform; pushDeps: Omit<PushDeps, "platform" | "link">; notifications: NotificationLike[] } {
  const KEY = "herdr.demo.push.v1";
  const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; } })();
  let permission: NotificationPermission = (q.get("perm") as NotificationPermission | null) ?? saved.permission ?? "default";
  let endpoint: string | null = q.get("perm") === "denied" ? null : saved.endpoint ?? null;
  const save = () => localStorage.setItem(KEY, JSON.stringify({ permission, endpoint }));
  const sub = (): SubscriptionLike | null => endpoint ? {
    endpoint,
    toJSON: () => ({ endpoint: endpoint!, keys: { p256dh: "demo", auth: "demo" } }),
    unsubscribe: async () => { endpoint = null; save(); return true; },
  } : null;
  const notifications: NotificationLike[] = [];
  const reg: RegistrationLike = {
    pushManager: {
      getSubscription: async () => sub(),
      subscribe: async () => { endpoint = `https://push.example/demo/${Math.random().toString(36).slice(2)}`; save(); return sub()!; },
    },
    getNotifications: async () => [...notifications],
  };
  const platform: Platform = {
    standalone: q.get("standalone") !== "0",
    ios: q.get("ios") === "1",
    secure: q.get("secure") !== "0",
    pushSupported: true,
    permission: () => permission,
  };
  return {
    platform,
    notifications,
    pushDeps: {
      registration: async () => reg,
      requestPermission: async () => {
        await sleep(300);
        if (permission !== "denied") permission = "granted";
        save();
        return permission;
      },
      userAgent: navigator.userAgent,
    },
  };
}

/** A notification as the service worker would show it; tapping it opens the URL. */
export function showDemoNotification(p: { t: string; b: string; u: string }): void {
  document.querySelector(".demo-toast")?.remove();
  const el = document.createElement("button");
  el.className = "demo-toast";
  el.innerHTML = `<img src="icon-192.png" alt="" width="36" height="36"><span><strong></strong><span></span></span>`;
  el.querySelector("strong")!.textContent = p.t;
  (el.querySelector("span > span") as HTMLElement).textContent = p.b;
  el.onclick = () => { el.remove(); location.hash = new URL(p.u, location.href).hash; };
  document.body.append(el);
  setTimeout(() => el.remove(), 8000);
}
