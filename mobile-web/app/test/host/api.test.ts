import { describe, expect, it, vi } from "vitest";
import { HostApi, SseParser, toDataEvent, type DataEvent, type FetchLike, type SseMessage, type StreamState } from "../../src/host/api";
import { FakeHost, TOKEN } from "./fake-host";

const enc = new TextEncoder();

describe("SseParser", () => {
  const parse = (chunks: (string | Uint8Array)[]) => {
    const out: SseMessage[] = [];
    const p = new SseParser((m) => out.push(m));
    for (const c of chunks) p.push(c);
    return out;
  };
  const wire = 'event: agent\ndata: {"a":1}\n\n: ping\n\nevent: jobs\ndata: line1\ndata: line2\n\nevent: x\r\ndata: crlf\r\n\r\n';
  const expected: SseMessage[] = [
    { event: "agent", data: '{"a":1}' },
    { event: "jobs", data: "line1\nline2" },
    { event: "x", data: "crlf" },
  ];

  it("parses a whole stream", () => {
    expect(parse([wire])).toEqual(expected);
  });

  it("gives the same events at every split point, and byte by byte", () => {
    const bytes = enc.encode(wire);
    for (let i = 0; i <= bytes.length; i++) expect(parse([bytes.slice(0, i), bytes.slice(i)])).toEqual(expected);
    expect(parse([...bytes].map((b) => new Uint8Array([b])))).toEqual(expected);
  });

  it("keeps a multi-byte character split across chunks", () => {
    const bytes = enc.encode('event: a\ndata: "héllo ⑂ 🙂"\n\n');
    for (let i = 0; i <= bytes.length; i++) expect(parse([bytes.slice(0, i), bytes.slice(i)])).toEqual([{ event: "a", data: '"héllo ⑂ 🙂"' }]);
  });

  it("handles \\r at a chunk end followed by \\n, and a lone \\r", () => {
    expect(parse(["event: a\r", "\ndata: 1\r", "\n\r", "\n"])).toEqual([{ event: "a", data: "1" }]);
    expect(parse(["event: a\rdata: 1\r\r"])).toEqual([{ event: "a", data: "1" }]);
  });

  it("drops comments, heartbeats and data-less events; default name is message; strips one space; BOM", () => {
    expect(parse([": ping\n\n", ": ping\n\n", "event: ghost\n\n", "data:x\n\n", "data:  two\n\n"])).toEqual([
      { event: "message", data: "x" },
      { event: "message", data: " two" },
    ]);
    expect(parse(["\ufeffevent: a\ndata: 1\n\n"])).toEqual([{ event: "a", data: "1" }]);
  });

  it("waits for the blank line, and an event name does not leak into the next event", () => {
    const out = parse(["event: a\ndata: 1\n"]);
    expect(out).toEqual([]);
    expect(parse(["event: a\ndata: 1\n\n", "data: 2\n\n"])).toEqual([{ event: "a", data: "1" }, { event: "message", data: "2" }]);
  });

  it("remembers retry", () => {
    const p = new SseParser(() => {});
    p.push("retry: 2500\n\n");
    expect(p.retry).toBe(2500);
  });
});

describe("toDataEvent", () => {
  it("types known events, ignores unknown names and bad json", () => {
    expect(toDataEvent({ event: "agent-gone", data: '{"seq":4,"key":"studio/t1"}' })).toEqual({ type: "agent-gone", seq: 4, key: "studio/t1" });
    expect(toDataEvent({ event: "job-done", data: '{"seq":5,"id":"j","name":null,"repoPath":null,"path":"/p"}' })?.type).toBe("job-done");
    expect(toDataEvent({ event: "future", data: "{}" })).toBeNull();
    expect(toDataEvent({ event: "agent", data: "{oops" })).toBeNull();
    expect(toDataEvent({ event: "agent", data: "3" })).toBeNull();
  });
});

describe("data routes", () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const recorder = (answer: (path: string, method: string) => Response | Promise<Response>) => {
    const calls: { method: string; url: string; auth?: string; body?: any }[] = [];
    const f = vi.fn<FetchLike>(async (input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ method, url: input, auth: headers.authorization, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return answer(input, method);
    });
    return { f, calls, api: new HostApi(f) };
  };

  it("sends every route with the bearer token and the right path", async () => {
    const { api, calls } = recorder(() => json(200, {}));
    await api.snapshot(TOKEN);
    await api.peek(TOKEN, "studio", "t3");
    await api.place(TOKEN, "/code/a b", "devbox");
    await api.projects(TOKEN);
    await api.branches(TOKEN, "acme/app");
    await api.worktrees(TOKEN, "/code/app");
    await api.newSpaceOptions(TOKEN, "devbox");
    await api.newSpaceOptions(TOKEN);
    await api.chats(TOKEN, { q: "login", agent: "claude", offset: 150, machine: "devbox" });
    await api.chats(TOKEN);
    await api.chat(TOKEN, "devbox", "id/1", { q: "x", offset: 2 });
    await api.newSpace(TOKEN, { requestId: "r1", folder: "~/code", tile: "claude", branch: "x" });
    await api.startAgent(TOKEN, { requestId: "r2", address: "t1", tile: "claude" });
    await api.fork(TOKEN, { requestId: "r3", address: "t1", message: "hi" });
    await api.resume(TOKEN, { requestId: "r4", machine: "devbox", id: "s1" });
    await api.watch(TOKEN, { address: "t1", requestId: "r5" });
    await api.unwatch(TOKEN, "studio", "t1");
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET /api/data/snapshot",
      "GET /api/agents/studio/t3/peek",
      "GET /api/places?machine=devbox&folder=%2Fcode%2Fa+b",
      "GET /api/projects",
      "GET /api/projects/branches?repo=acme%2Fapp",
      "GET /api/worktrees?folder=%2Fcode%2Fapp",
      "GET /api/new-space/options?machine=devbox",
      "GET /api/new-space/options",
      "GET /api/chats?machine=devbox&q=login&agent=claude&offset=150",
      "GET /api/chats",
      "GET /api/chats/devbox/id%2F1?q=x&offset=2",
      "POST /api/actions/new-space",
      "POST /api/actions/agent",
      "POST /api/actions/fork",
      "POST /api/actions/resume",
      "POST /api/notify/watch",
      "DELETE /api/notify/watch/studio/t1",
    ]);
    expect(calls.every((c) => c.auth === `Bearer ${TOKEN}`)).toBe(true);
    expect(calls[11]!.body).toEqual({ requestId: "r1", folder: "~/code", tile: "claude", branch: "x" });
  });

  it("returns data on success, including the 200 {available:false} peek", async () => {
    const { api } = recorder(() => json(200, { available: false, reason: "remote" }));
    expect(await api.peek(TOKEN, "devbox", "t1")).toEqual({ ok: true, data: { available: false, reason: "remote" } });
  });

  it.each([[404, "not found"], [401, "unauthorized"], [503, "down"]])("maps %i to unavailable", async (status, error) => {
    const { api } = recorder(() => json(status, { error }));
    expect(await api.snapshot(TOKEN)).toMatchObject({ ok: false, unavailable: true, status, error });
  });

  it("keeps a 503's missing part and machine", async () => {
    const { api } = recorder(() => json(503, { unavailable: "fr", machine: "devbox", error: "fr is too old" }));
    expect(await api.chats(TOKEN, { machine: "devbox" })).toMatchObject({ ok: false, unavailable: true, what: "fr", machine: "devbox", error: "fr is too old" });
  });

  it("maps an unreachable host to unavailable with status 0", async () => {
    const host = new FakeHost();
    host.down = true;
    expect(await new HostApi(host.fetch).snapshot(TOKEN)).toMatchObject({ ok: false, unavailable: true, status: 0 });
  });

  it("keeps other refusals as errors with the body (a 504 fork names its terminal)", async () => {
    const { api } = recorder(() => json(504, { error: "took too long", terminal: "t9" }));
    expect(await api.fork(TOKEN, { requestId: "r", address: "t1" })).toMatchObject({ ok: false, unavailable: false, status: 504, error: "took too long", body: { terminal: "t9" } });
    const r2 = recorder(() => json(409, { error: "No Claude chat to fork here" }));
    expect(await r2.api.fork(TOKEN, { requestId: "r", address: "t1" })).toMatchObject({ ok: false, unavailable: false, status: 409 });
  });

  it("reads and writes the commandDone and ezJobs push prefs", async () => {
    const host = new FakeHost();
    const api = new HostApi(host.fetch);
    expect(await api.prefs(TOKEN)).toMatchObject({ commandDone: true, ezJobs: true });
    expect(await api.setPrefs(TOKEN, { commandDone: false })).toMatchObject({ commandDone: false, ezJobs: true });
    expect(host.calls("/api/push/prefs", "PUT")[0]!.body).toEqual({ commandDone: false });
  });
});

describe("openEvents", () => {
  const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const snap = (seq: number) => frame("snapshot", { seq, machine: "studio", actions: ["agent"], tools: {}, machineTools: {}, agents: {}, places: {}, jobs: [], creates: [], watches: [], prPoller: { holder: null, state: "idle", text: "idle" } });

  /** A response whose body the test feeds by hand. */
  function feed() {
    let c!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (x) => { c = x; } });
    return { res: new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }), push: (s: string | Uint8Array) => c.enqueue(typeof s === "string" ? enc.encode(s) : s), end: () => c.close() };
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await tick(); expect(ok()).toBe(true); };

  function setup(answers: (n: number, init: RequestInit) => Response | Promise<Response>, o: { idleMs?: number } = {}) {
    const events: DataEvent[] = [];
    const states: string[] = [];
    const delays: number[] = [];
    const inits: RequestInit[] = [];
    const f = vi.fn<FetchLike>(async (_url, init) => { inits.push(init!); return answers(inits.length - 1, init!); });
    const api = new HostApi(f);
    const stream = api.openEvents(TOKEN, {
      onEvent: (e) => events.push(e),
      onState: (s: StreamState) => states.push(s),
      baseMs: 100, maxMs: 450, idleMs: o.idleMs ?? 0,
      sleep: async (ms) => { delays.push(ms); await tick(); },
    });
    return { events, states, delays, inits, f, stream };
  }

  it("sends a Bearer header (never the token in the url) and delivers events split at any byte", async () => {
    const a = feed();
    const t = setup(() => a.res);
    const bytes = enc.encode(snap(1) + ": ping\n\n" + frame("agent", { seq: 2, key: "studio/t1", value: { title: "héllo ⑂" } }) + frame("agent-gone", { seq: 3, key: "studio/t1" }));
    for (let i = 0; i < bytes.length; i += 3) a.push(bytes.slice(i, i + 3));
    await until(() => t.events.length === 3);
    expect(t.events.map((e) => e.type)).toEqual(["snapshot", "agent", "agent-gone"]);
    expect((t.events[1] as any).value.title).toBe("héllo ⑂");
    expect(t.f.mock.calls[0]![0]).toBe("/api/data/events");
    expect((t.inits[0]!.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(t.states).toEqual(["connecting", "open"]);
    t.stream.close();
    await until(() => t.states.at(-1) === "closed");
  });

  it("reconnects with backoff after the stream ends, and every connect starts with a snapshot", async () => {
    const feeds = [feed(), feed(), feed()];
    const t = setup((n) => feeds[n]!.res);
    feeds[0]!.push(snap(1)); feeds[0]!.end();
    await until(() => t.inits.length === 2);
    feeds[1]!.push(snap(7));
    await until(() => t.events.length === 2);
    feeds[1]!.end();
    await until(() => t.inits.length === 3);
    // a snapshot resets the backoff: both waits are the base delay
    expect(t.delays).toEqual([100, 100]);
    feeds[2]!.push(snap(9));
    await until(() => t.events.length === 3);
    expect(t.events.map((e) => (e as any).seq)).toEqual([1, 7, 9]);
    t.stream.close();
  });

  it("backs off exponentially on failures up to the cap, then resets", async () => {
    const ok = feed();
    const t = setup((n) => {
      if (n === 0) throw new TypeError("Failed to fetch");
      if (n === 1) return new Response("x", { status: 502 });
      if (n === 2) return new Response("x", { status: 503 });
      if (n === 3) return new Response("x", { status: 500 });
      return ok.res;
    });
    await until(() => t.inits.length === 5);
    expect(t.delays).toEqual([100, 200, 400, 450]);
    expect(t.states.filter((s) => s === "reconnecting").length).toBeGreaterThanOrEqual(4);
    ok.push(snap(1));
    await until(() => t.events.length === 1);
    t.stream.close();
  });

  it.each([401, 404])("stops on %i as unavailable and does not retry", async (status) => {
    const t = setup(() => new Response(JSON.stringify({ error: "x" }), { status }));
    await until(() => t.states.includes("unavailable"));
    await tick(); await tick();
    expect(t.inits).toHaveLength(1);
    expect(t.delays).toEqual([]);
  });

  it("drops a silent stream after the idle timeout and reconnects", async () => {
    vi.useFakeTimers();
    try {
      const events: DataEvent[] = [];
      let n = 0;
      const first = feed();
      const second = feed();
      const f = vi.fn<FetchLike>(async (_u, init) => {
        const which = n++;
        const r = which === 0 ? first : second;
        init!.signal!.addEventListener("abort", () => { try { r.end(); } catch { /* closed */ } });
        return r.res;
      });
      const stream = new HostApi(f).openEvents(TOKEN, { onEvent: (e) => events.push(e), baseMs: 10, idleMs: 1000 });
      await vi.advanceTimersByTimeAsync(1);
      first.push(snap(1));
      await vi.advanceTimersByTimeAsync(500);
      first.push(": ping\n\n");
      await vi.advanceTimersByTimeAsync(900); // heartbeat kept it alive
      expect(n).toBe(1);
      await vi.advanceTimersByTimeAsync(300); // now silent for > 1000
      await vi.advanceTimersByTimeAsync(50);
      expect(n).toBe(2);
      second.push(snap(2));
      await vi.advanceTimersByTimeAsync(1);
      expect(events.map((e) => e.type)).toEqual(["snapshot", "snapshot"]);
      stream.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("close() aborts the request and stops reconnecting", async () => {
    const a = feed();
    const t = setup(() => a.res);
    a.push(snap(1));
    await until(() => t.events.length === 1);
    t.stream.close();
    await until(() => t.states.at(-1) === "closed");
    expect((t.inits[0]!.signal as AbortSignal).aborted).toBe(true);
    expect(t.inits).toHaveLength(1);
  });
});
