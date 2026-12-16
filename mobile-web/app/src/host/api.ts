/**
 * The Herdr host's HTTP API (`mobile-web/host`), same origin as the app. Pairing routes are open;
 * the others take the device token as `Authorization: Bearer`. The token is never logged here.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HostMachine {
  name: string;
  id?: string;
  host: string;
  port: number;
  user: string;
  fingerprints: string[];
  note?: string;
  source: "host";
}

export interface Excluded { name: string; reason: string }

export interface PairedResult {
  deviceToken: string;
  device: { name: string; fingerprint: string };
  machines: HostMachine[];
  excluded: Excluded[];
}

export type PairPoll =
  | { state: "waiting" | "declined" | "expired" | "paired-collected" }
  | { state: "failed"; error?: string }
  | ({ state: "paired" } & PairedResult);

/** `GET /api/web`: whether the host's web origin is up (design D1). */
export interface WebStatus { available: boolean; origin?: string; reason?: string }

export interface PushPrefs { needsYou: boolean; finished: boolean; hideText: boolean }

export interface PushSubscriptionBody { endpoint: string; keys: { p256dh: string; auth: string } }

/** A refusal from the host: HTTP status, the `X-Pair-Reason` header when given, and its `{error}`. */
export class HostApiError extends Error {
  override name = "HostApiError";
  constructor(readonly status: number, message: string, readonly reason?: string) {
    super(message);
  }
}

/** The host could not be reached at all (offline, not served by a host...). */
export class HostUnreachableError extends Error {
  override name = "HostUnreachableError";
}

export class HostApi {
  constructor(private fetchImpl: FetchLike = (i, init) => fetch(i, init), private base = "") {}

  private async request<T>(method: string, path: string, o: { token?: string; body?: unknown } = {}): Promise<T> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (o.body !== undefined) headers["content-type"] = "application/json";
    if (o.token) headers.authorization = `Bearer ${o.token}`;
    let res: Response;
    try {
      res = await this.fetchImpl(this.base + path, { method, headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}), cache: "no-store" });
    } catch (e) {
      throw new HostUnreachableError(`could not reach the computer: ${(e as Error).message}`);
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = json && typeof json.error === "string" ? json.error : `HTTP ${res.status}`;
      throw new HostApiError(res.status, msg, res.headers.get("X-Pair-Reason") ?? undefined);
    }
    return json as T;
  }

  /** True only when a Herdr host answers `/api/health` with `{ok: true}`. */
  async health(): Promise<boolean> {
    try {
      const r = await this.request<{ ok?: unknown }>("GET", "/api/health");
      return r?.ok === true;
    } catch {
      return false;
    }
  }

  pair(body: { code: string; publicKeyLine: string; deviceName: string }): Promise<{ id: string }> {
    return this.request("POST", "/api/pair", { body });
  }

  pollPair(id: string): Promise<PairPoll> {
    return this.request("GET", `/api/pair/${encodeURIComponent(id)}`);
  }

  machines(token: string): Promise<{ machines: HostMachine[]; excluded: Excluded[] }> {
    return this.request("GET", "/api/machines", { token });
  }

  pushKey(token: string): Promise<{ publicKey: string }> {
    return this.request("GET", "/api/push/key", { token });
  }

  subscribe(token: string, subscription: PushSubscriptionBody, userAgent: string): Promise<unknown> {
    return this.request("POST", "/api/push/subscribe", { token, body: { subscription, userAgent } });
  }

  unsubscribe(token: string, endpoint: string): Promise<unknown> {
    return this.request("POST", "/api/push/unsubscribe", { token, body: { endpoint } });
  }

  prefs(token: string): Promise<PushPrefs> {
    return this.request("GET", "/api/push/prefs", { token });
  }

  setPrefs(token: string, patch: Partial<PushPrefs>): Promise<PushPrefs> {
    return this.request("PUT", "/api/push/prefs", { token, body: patch });
  }

  /** Whether this host serves web panes (its web origin), and why not. */
  web(token: string): Promise<WebStatus> {
    return this.request("GET", "/api/web", { token });
  }

  /** A one-use ticket URL on the web origin for one web pane (`machine` as the host names it). */
  webOpen(token: string, body: { machine: string; url: string }): Promise<{ url: string }> {
    return this.request("POST", "/api/web/open", { token, body });
  }

  badge(token: string): Promise<{ count: number }> {
    return this.request("GET", "/api/push/badge", { token });
  }
}
