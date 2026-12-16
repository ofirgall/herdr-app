import { createHash } from "node:crypto";
import * as webpush from "web-push";
import type { VapidKeys } from "./keys.ts";
import type { PushStore, Subscription } from "./store.ts";

/** What the service worker receives (design D8). */
export interface PushPayload {
  /** title */
  t: string;
  /** body */
  b: string;
  /** URL to open */
  u: string;
  tag: string;
  /** badge count */
  n: number;
}

export type Urgency = "high" | "normal";

export interface SendResult {
  deviceId: string;
  endpoint: string;
  userAgent: string;
  /** HTTP status of the push service; 0 when it could not be reached. */
  status: number;
  ok: boolean;
  /** The subscription was deleted (404/410). */
  removed: boolean;
  error?: string;
}

export const TTL_SECONDS = 3600;

/** A short stable topic (RFC 8030: at most 32 characters of base64url) from the tag, so repeats collapse. */
export function topicOf(tag: string): string {
  return createHash("sha256").update(tag).digest("base64url").slice(0, 22);
}

/** The last part of an endpoint, to tell subscriptions apart without printing the secret path. */
export function endpointTail(endpoint: string): string {
  return endpoint.length > 12 ? `…${endpoint.slice(-12)}` : endpoint;
}

/** A short name for a user agent: "iPhone", "Android", "Safari", ... */
export function shortAgent(ua: string): string {
  if (/iPhone|iPad/.test(ua)) return "iPhone/iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/Edg\//.test(ua)) return "Edge";
  if (/Chrome\//.test(ua)) return "Chrome";
  if (/Safari\//.test(ua)) return "Safari";
  return ua.slice(0, 16) || "unknown";
}

export interface SenderOptions {
  keys: VapidKeys;
  store: PushStore;
  log?: (line: string) => void;
  /** The HTTP client; tests may count calls. Default: global fetch. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Sends Web Push messages. web-push encrypts and signs (VAPID); the request itself
 * goes through `fetch`, which also lets tests point endpoints at a local server.
 */
export class Sender {
  constructor(private opts: SenderOptions) {}

  /** One message to one subscription. Cleans up a dead subscription; never throws. */
  async send(deviceId: string, sub: Subscription, payload: PushPayload, urgency: Urgency): Promise<SendResult> {
    const { store, log } = this.opts;
    const base = { deviceId, endpoint: sub.endpoint, userAgent: sub.userAgent };
    try {
      const d = webpush.generateRequestDetails({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify(payload), {
        vapidDetails: this.opts.keys.details(),
        TTL: TTL_SECONDS,
        urgency,
        topic: topicOf(payload.tag),
      });
      const res = await (this.opts.fetch ?? fetch)(d.endpoint, {
        method: d.method,
        headers: d.headers as Record<string, string>,
        body: new Uint8Array(d.body as Buffer),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000),
      });
      const text = await res.text().catch(() => "");
      if (res.status >= 200 && res.status < 300) {
        store.markOk(sub.endpoint);
        return { ...base, status: res.status, ok: true, removed: false };
      }
      if (res.status === 404 || res.status === 410) {
        store.deleteEndpoint(sub.endpoint);
        log?.(`push: ${endpointTail(sub.endpoint)} is gone (${res.status}); subscription removed`);
        return { ...base, status: res.status, ok: false, removed: true, error: `gone (${res.status})` };
      }
      const error = `push service answered ${res.status}${text ? `: ${text.slice(0, 120)}` : ""}`;
      store.markError(sub.endpoint, error);
      log?.(`push: ${endpointTail(sub.endpoint)}: ${error}`);
      return { ...base, status: res.status, ok: false, removed: false, error };
    } catch (e) {
      const error = (e as Error).message || String(e);
      store.markError(sub.endpoint, error);
      log?.(`push: ${endpointTail(sub.endpoint)}: ${error}`);
      return { ...base, status: 0, ok: false, removed: false, error };
    }
  }

  /** The same message to every subscription of one device. */
  async sendToDevice(deviceId: string, payload: PushPayload, urgency: Urgency): Promise<SendResult[]> {
    return Promise.all(this.opts.store.subscriptions(deviceId).map((s) => this.send(deviceId, s, payload, urgency)));
  }
}
