/**
 * Web panes on the phone (design D6): what kind of page a pane's URL is, how its row reads, and
 * what the app may do with it. Pages on `localhost` go through the host's web origin with a
 * one-use ticket; public `https://` pages load directly; the rest can only be opened on the computer.
 */
import type { MachineConfig } from "../transport";
import { HostApiError, HostUnreachableError, type HostApi, type WebStatus } from "./api";
import type { PairingStore } from "./pairing";

export type WebKind =
  /** `localhost`, `127.0.0.1` or `[::1]` over http(s): through the host's proxy. */
  | "proxy"
  /** A public `https://` page: straight into the frame. */
  | "public"
  /** A file (`file://`, `/path`, `~/path`). */
  | "file"
  /** Anything else (a LAN address, plain `http://`, an odd scheme): only the computer can show it. */
  | "elsewhere";

export interface WebTarget {
  kind: WebKind;
  /** What the row shows: `host:port`, the host of a public page, or a file's name. */
  label: string;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** An address the phone can't reach as the computer does: private ranges, `.local`, plain names. */
function privateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (!h.includes(".") && !h.startsWith("[")) return true; // a plain hostname ("nas")
  if (/\.(local|lan|home|internal|home\.arpa)$/.test(h)) return true;
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || a === 127 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  }
  if (h.startsWith("[")) return /^\[(fc|fd|fe80)/.test(h); // unique local and link local IPv6
  return false;
}

const fileName = (path: string): string => {
  let p = path;
  try { p = decodeURIComponent(path); } catch { /* keep as is */ }
  const parts = p.replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] || p || "file";
};

/** What kind of page a web pane's URL names (webview.rs reads `/x`, `~/x` and `file://` as files). */
export function classifyWebUrl(raw: string): WebTarget {
  const url = raw.trim();
  if (url.startsWith("/") || url === "~" || url.startsWith("~/")) return { kind: "file", label: fileName(url) };
  let u: URL;
  try { u = new URL(url); } catch { return { kind: "elsewhere", label: url || "web page" }; }
  if (u.protocol === "file:") return { kind: "file", label: fileName(u.pathname) };
  if (u.protocol !== "http:" && u.protocol !== "https:") return { kind: "elsewhere", label: url };
  const host = u.hostname.toLowerCase();
  const port = u.port || (u.protocol === "https:" ? "443" : "80");
  if (LOCAL_HOSTS.has(host)) return { kind: "proxy", label: `${host}:${port}` };
  const label = u.port ? `${host}:${u.port}` : host;
  if (u.protocol === "https:" && !privateHost(host)) return { kind: "public", label };
  return { kind: "elsewhere", label };
}

/** Why a proxied page can't be asked for from this phone, or null when it can. */
export function webBlocked(config: Pick<MachineConfig, "source">, pairing: Pick<PairingStore, "paired">, status: WebStatus | null): string | null {
  if (!pairing.paired || config.source !== "host") return NO_HOST;
  if (status && !status.available) return status.reason || "Web pages aren't available from your computer right now.";
  return null;
}

export const NO_HOST = "Needs the Herdr host on your computer";

/** The machine name the host knows a web pane's machine by: a forwarded machine's own, else the computer's. */
export const webMachine = (config: Pick<MachineConfig, "name">, paneMachine?: string): string => paneMachine || config.name;

/**
 * `GET /api/web` as a status. A host without the route (started before web panes) reads as
 * unavailable; an unreachable host as null (unknown: the screen says so when tapped).
 */
export async function loadWebStatus(api: Pick<HostApi, "web">, token: string): Promise<WebStatus | null> {
  try {
    const r = await api.web(token);
    return { available: r?.available === true, ...(typeof r?.origin === "string" ? { origin: r.origin } : {}), ...(typeof r?.reason === "string" ? { reason: r.reason } : {}) };
  } catch (e) {
    if (e instanceof HostApiError && e.status === 404) return { available: false, reason: "Restart the Herdr host on your computer to open web pages." };
    return null;
  }
}

/** A failed ticket as the person should read it (design D6: 403, 409 and 502 each say what happened). */
export function ticketError(e: unknown, o: { computer: string; machine: string }): string {
  if (e instanceof HostUnreachableError) return `Couldn't reach ${o.computer}. Check that it's on and on your tailnet.`;
  if (e instanceof HostApiError) {
    switch (e.status) {
      case 401: return `${o.computer} doesn't know this phone any more. Unpair in Settings and pair again.`;
      case 403: return `${o.computer} won't open this page: it's no longer a localhost web pane in this space.`;
      case 409: return `Web pages aren't available from ${o.computer}${e.message && !/^HTTP /.test(e.message) ? `: ${e.message}` : "."}`;
      case 502: return `${o.machine} can't be reached.`;
      case 400: return `${o.computer} couldn't open this page: ${e.message}`;
      default: return `${o.computer} couldn't open this page (${e.message}).`;
    }
  }
  return `Couldn't open this page: ${(e as Error)?.message ?? String(e)}`;
}
