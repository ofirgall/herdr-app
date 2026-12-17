/**
 * Demo mode only: a stand-in for the Herdr host's HTTP API (pairing, machines, push prefs) and
 * for the browser's push side, so the onboarding, pairing and Settings screens can be looked at.
 *
 * Codes: DEMO-CODE pairs after 2 s; NOPE-NOPE is declined; FA11-FA11 fails on the computer;
 * 0000-0000 is expired; 9999-9999 is locked; anything else is a wrong code.
 * URL switches: `nohost` (no host answers), `datadown` (every data route answers 404: host-data features off), `standalone=0`, `ios=1`, `secure=0`, `perm=denied`,
 * `webdown` (the web origin is unavailable), `weberr=403|409|502` (web pane tickets fail so).
 *
 * Web panes: `/api/web/open` answers with a blob: page standing in for the proxied one. Its clock
 * ticks with setInterval, not server-sent events: a real EventSource needs a server behind it.
 */
import type { FetchLike, HostMachine } from "../host/api";
import { formatCodeInput } from "../host/pairing";
import type { Platform } from "../host/platform";
import { demoEventStream, demoSnapshot } from "./host-data";
import { handleDemoRoute } from "./host-routes";
import type { NotificationLike, PushDeps, RegistrationLike, SubscriptionLike } from "../host/push";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface DemoHostOptions {
  /** The machines `/api/machines` returns (changeable, to show a refresh). */
  machines: () => HostMachine[];
  excluded: () => { name: string; reason: string }[];
  /** No host answers (the app is "not served by a Herdr host"). */
  noHost?: boolean;
  /** An old host: the data routes (`/api/data/*`, peek, places, chats, actions...) answer 404. */
  dataDown?: boolean;
  /** How long the computer takes to answer the confirm. */
  confirmMs?: number;
  /** Web panes: `down` = the web origin is unavailable; `error` = tickets fail with this status. */
  web?: { down?: boolean; error?: number };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The stand-in for a proxied page: which page it is, and a clock that ticks every second. */
export function demoWebPage(machine: string, url: string): string {
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(url)}</title><style>
body{margin:0;font:16px/1.5 -apple-system,system-ui,sans-serif;color:#1f2328;background:#fff}
main{padding:28px 22px}h1{font-size:22px;margin:0 0 4px}.u{font:13px ui-monospace,Menlo,monospace;color:#59636e;word-break:break-all}
.clock{margin:28px 0 8px;font:600 44px ui-monospace,Menlo,monospace;letter-spacing:.02em}.live{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:#1a7f37}
.live:before{content:"";width:8px;height:8px;border-radius:50%;background:#1a7f37}p{color:#59636e;font-size:14px}
</style></head><body><main><h1>Live preview</h1><div class="u">${esc(machine)} · ${esc(url)}</div>
<div class="clock" id="c">--:--:--</div><div class="live" id="n">live · 0 events</div>
<p>Demo page. On a real host this is the page on the computer, through its web origin, with its live updates (server-sent events, WebSockets). Here a timer stands in for them.</p></main>
<script>let n=0;const t=()=>{document.getElementById("c").textContent=new Date().toLocaleTimeString([], {hour12:false});document.getElementById("n").textContent="live · "+(n++)+" events"};t();setInterval(t,1000);</script></body></html>`;
  return URL.createObjectURL(new Blob([html], { type: "text/html" }));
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
  let prefs = { needsYou: true, finished: false, hideText: false, commandDone: true, ezJobs: true };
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
    if (p === "/api/web" && method === "GET") {
      return json(200, o.web?.down
        ? { available: false, origin: "", reason: "Web pages are off: port 8444 is already served by something else on studio." }
        : { available: true, origin: "https://studio.tail0.ts.net:8444" });
    }
    if (p === "/api/web/open" && method === "POST") {
      const machine = String(body.machine ?? "");
      const target = String(body.url ?? "");
      if (o.web?.down) return json(409, { error: "port 8444 is already served by something else" });
      const err = o.web?.error;
      if (err === 403) return json(403, { error: "that page isn't a localhost web pane in the layout" });
      if (err === 409) return json(409, { error: "port 8444 is already served by something else" });
      if (err === 502) return json(502, { error: `${machine} can't be reached` });
      if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(target)) return json(403, { error: "not a localhost page" });
      return json(200, { url: demoWebPage(machine, target) });
    }
    if (DATA_ROUTE.test(p)) {
      if (o.dataDown) return json(404, { error: "not found" });
      if (p === "/api/data/snapshot" && method === "GET") return json(200, demoSnapshot());
      if (p === "/api/data/events" && method === "GET") {
        return new Response(demoEventStream(), { status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
      }
      const r = await handleDemoRoute({ method, path: p, url, body });
      if (r) return r;
    }
    return json(404, { error: "not found" });
  };
}

/** The routes `mobile-host-data` adds. */
const DATA_ROUTE = /^\/api\/(data|agents|places|projects|worktrees|new-space|chats|actions|notify|mdp)(\/|$)/;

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
