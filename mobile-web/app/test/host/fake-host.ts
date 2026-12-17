/** A scripted Herdr host API (the contract of mobile-web/host), as a fetch, recording requests. */
import { vi } from "vitest";
import type { FetchLike, HostMachine, PairPoll, PushPrefs } from "../../src/host/api";

export const TOKEN = "dev-token-SECRET-1234567890";

export interface Recorded { method: string; path: string; auth?: string; body?: any }

export class FakeHost {
  requests: Recorded[] = [];
  health: unknown = { ok: true };
  /** What `POST /api/pair` answers: 202 with an id, or a refusal. */
  pairAnswer: { status: number; reason?: string; error?: string } = { status: 202 };
  /** Poll answers in order; the last one repeats. */
  polls: PairPoll[] = [{ state: "waiting" }];
  machines: HostMachine[] = [];
  excluded = [{ name: "pi", reason: "reached through a command" }];
  machinesStatus = 200;
  prefs: PushPrefs = { needsYou: true, finished: false, hideText: false, commandDone: true, ezJobs: true };
  publicKey = "BPq3UuPMUXb7pr6R8B-4CrJW_c3jYEu9hCZ-5ZtaqsCULEJ8Qj9Nrj1vK8E-VmBMbKl4EzA4Ixt9EgzGdLGc1yk";
  badge = 0;
  down = false;
  /** `GET /api/web`'s answer; null: the route is missing (a host from before web panes). */
  web: { available: boolean; origin?: string; reason?: string } | null = { available: true, origin: "https://studio.ts.net:8444" };
  /** `POST /api/web/open`: 200 hands out ticket URLs; other statuses refuse with `error`. */
  webOpen: { status: number; error?: string } = { status: 200 };
  tickets = 0;
  private polled = 0;

  readonly fetch = vi.fn<FetchLike>(async (input, init) => {
    if (this.down) throw new TypeError("Failed to fetch");
    const url = new URL(input, "https://studio.ts.net");
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    this.requests.push({ method, path: url.pathname, auth: headers.authorization, body });
    const json = (status: number, b: unknown, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...h } });
    const p = url.pathname;
    if (p === "/api/health") return this.health === null ? new Response("nope", { status: 404 }) : json(200, this.health);
    if (p === "/api/pair" && method === "POST") {
      const a = this.pairAnswer;
      return a.status === 202 ? json(202, { id: "req-1" }) : json(a.status, { error: a.error ?? "refused" }, a.reason ? { "X-Pair-Reason": a.reason } : {});
    }
    if (p.startsWith("/api/pair/")) {
      if (p !== "/api/pair/req-1") return json(404, { error: "unknown pairing request" });
      const r = this.polls[Math.min(this.polled++, this.polls.length - 1)]!;
      return json(200, r);
    }
    if (headers.authorization !== `Bearer ${TOKEN}`) return json(401, { error: "unauthorized" });
    if (p === "/api/machines") return this.machinesStatus === 200 ? json(200, { machines: this.machines, excluded: this.excluded }) : json(this.machinesStatus, { error: "core down" });
    if (p === "/api/push/key") return json(200, { publicKey: this.publicKey });
    if (p === "/api/push/subscribe" || p === "/api/push/unsubscribe") return json(200, { ok: true });
    if (p === "/api/push/prefs") {
      if (method === "PUT") this.prefs = { ...this.prefs, ...body };
      return json(200, this.prefs);
    }
    if (p === "/api/push/badge") return json(200, { count: this.badge });
    if (p === "/api/web" && method === "GET") return this.web ? json(200, this.web) : json(404, { error: "not found" });
    if (p === "/api/web/open" && method === "POST") {
      if (this.webOpen.status !== 200) return json(this.webOpen.status, { error: this.webOpen.error ?? "refused" });
      return json(200, { url: `https://studio.ts.net:8444/__herdr/open?t=ticket-${++this.tickets}&to=%2F` });
    }
    return json(404, { error: "not found" });
  });

  calls(path: string, method?: string): Recorded[] { return this.requests.filter((r) => r.path === path && (!method || r.method === method)); }
}

export const hostMachine = (name: string, host: string, o: Partial<HostMachine> = {}): HostMachine =>
  ({ name, host, port: 22, user: "me", fingerprints: [`SHA256:${name}-ed25519`], source: "host", ...o });

export const paired = (machines: HostMachine[], excluded = [{ name: "pi", reason: "reached through a command" }]): PairPoll =>
  ({ state: "paired", deviceToken: TOKEN, device: { name: "iphone", fingerprint: "SHA256:phone" }, machines, excluded });
