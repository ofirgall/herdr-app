import { describe, expect, it, vi } from "vitest";
import { REQUEST_ID_HEADER, createConversationTransport, mdpUrl } from "../../src/ui/conversation-transport";

const enc = new TextEncoder();

/** A fetch answering with a stream whose chunks the test pushes. */
function streamingFetch() {
  const calls: { url: string; init: RequestInit }[] = [];
  let push!: (s: string) => void;
  let finish!: () => void;
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init: init ?? {} });
    if (!url.includes("/events")) return new Response(JSON.stringify({ ok: true }), { status: 200 });
    const body = new ReadableStream<Uint8Array>({ start(c) { push = (s) => { try { c.enqueue(enc.encode(s)); } catch { /* the reader cancelled it */ } }; finish = () => c.close(); } });
    return new Response(body, { status: 200 });
  });
  return { fetch, calls, push: (s: string) => push(s), finish: () => finish() };
}
const until = async (c: () => boolean) => { for (let i = 0; i < 200 && !c(); i++) await new Promise((r) => setTimeout(r, 5)); expect(c()).toBe(true); };

describe("the conversation transport over the host proxy", () => {
  it("sends every path under /api/mdp/<machine>/<address>/ with the device token", async () => {
    const f = streamingFetch();
    const t = createConversationTransport({ machine: "mb air", address: "t3/x", token: () => "tok", fetch: f.fetch });
    await t.fetch("index");
    await t.fetch("t/3.2");
    await t.fetch("/events?since=3");
    expect(f.calls.map((c) => c.url)).toEqual([
      "/api/mdp/mb%20air/t3%2Fx/index", "/api/mdp/mb%20air/t3%2Fx/t/3.2", "/api/mdp/mb%20air/t3%2Fx/events?since=3",
    ]);
    expect((f.calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect((f.calls[0]!.init.headers as Record<string, string>)[REQUEST_ID_HEADER.toLowerCase()]).toBeUndefined();
    expect(mdpUrl("m", "a", "asks/q1/answer")).toBe("/api/mdp/m/a/asks/q1/answer");
  });

  it("gives a write a fresh X-Request-Id (unless it has one), and keeps init and the body", async () => {
    const f = streamingFetch();
    let n = 0;
    const t = createConversationTransport({ machine: "m", address: "a", token: () => "tok", fetch: f.fetch, requestId: () => `id-${++n}` });
    await t.fetch("submit", { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
    await t.fetch("draft", { method: "POST", body: "{}", headers: { [REQUEST_ID_HEADER]: "mine" } });
    const h = (i: number) => f.calls[i]!.init.headers as Record<string, string>;
    expect(h(0)).toMatchObject({ authorization: "Bearer tok", "x-request-id": "id-1", "content-type": "application/json" });
    expect(h(1)["x-request-id"]).toBe("mine");
    expect(f.calls[0]!.init.method).toBe("POST");
    expect(f.calls[0]!.init.body).toBe("{}");
  });

  it("reads the token at each request (a re-pair changes it)", async () => {
    const f = streamingFetch();
    let tok = "one";
    const t = createConversationTransport({ machine: "m", address: "a", token: () => tok, fetch: f.fetch });
    await t.fetch("index");
    tok = "two";
    await t.fetch("index");
    expect(f.calls.map((c) => (c.init.headers as Record<string, string>).authorization)).toEqual(["Bearer one", "Bearer two"]);
  });

  it("parses the event stream: live once open, each event's name, data and id, frames cut anywhere; offline when it ends", async () => {
    const f = streamingFetch();
    const t = createConversationTransport({ machine: "m", address: "a", token: () => "tok", fetch: f.fetch });
    const got: unknown[] = [];
    const states: string[] = [];
    t.events("events?since=7", (type, data, id) => got.push([type, data, id]), (s) => states.push(s));
    await until(() => states.includes("live"));
    expect(f.calls[0]!.init).toMatchObject({ cache: "no-store" });
    expect((f.calls[0]!.init.headers as Record<string, string>)).toMatchObject({ accept: "text/event-stream", authorization: "Bearer tok" });
    f.push("retry: 2000\n\nid: 8\nevent: turn\nda");
    f.push('ta: {"n":4}\n\n: ping\n\nid: 9\nevent: ask\ndata: a\ndata: b\n\n');
    await until(() => got.length === 2);
    expect(got).toEqual([["turn", '{"n":4}', "8"], ["ask", "a\nb", "9"]]);
    f.finish();
    await until(() => states.includes("offline"));
    expect(states).toEqual(["live", "offline"]);
  });

  it("passes the agents and agent events whole; their frames carry no id, so the id handed on is the last turn event's (subagent-view 7.2)", async () => {
    const f = streamingFetch();
    const t = createConversationTransport({ machine: "m", address: "a", token: () => "tok", fetch: f.fetch });
    const got: unknown[] = [];
    t.events("events?since=7", (type, data, id) => got.push([type, data, id]), () => {});
    await until(() => f.calls.length === 1);
    // right after the connect: `agents` first (no id yet); then a turn event with its id; then agent frames with none
    f.push('event: version\ndata: {"assets":"x"}\n\nevent: agents\ndata: {"agents":[]}\n\nid: 8\nevent: turn\ndata: {"n":4}\n\nevent: agent\ndata: {"id":"ag1"}\n\nevent: agent\ndata: {"id":"ag1","status":"completed"}\n\n');
    await until(() => got.length === 5);
    expect(got).toEqual([
      ["version", '{"assets":"x"}', undefined], ["agents", '{"agents":[]}', undefined], ["turn", '{"n":4}', "8"],
      ["agent", '{"id":"ag1"}', "8"], ["agent", '{"id":"ag1","status":"completed"}', "8"],
    ]);
    f.finish();
  });

  it("reports offline for a refusal, and the closer stops the stream and silences it", async () => {
    const refuse = vi.fn(async () => new Response("no", { status: 503 }));
    const t = createConversationTransport({ machine: "m", address: "a", token: () => "tok", fetch: refuse });
    const states: string[] = [];
    t.events("events", () => {}, (s) => states.push(s));
    await until(() => states.length > 0);
    expect(states).toEqual(["offline"]);

    const f = streamingFetch();
    const t2 = createConversationTransport({ machine: "m", address: "a", token: () => "tok", fetch: f.fetch });
    const got: string[] = [];
    const st2: string[] = [];
    const close = t2.events("events", (type) => got.push(type), (s) => st2.push(s));
    await until(() => st2.includes("live"));
    close();
    expect((f.calls[0]!.init.signal as AbortSignal).aborted).toBe(true);
    f.push("event: turn\ndata: 1\n\n");
    await new Promise((r) => setTimeout(r, 20));
    expect(got).toEqual([]);
    expect(st2).toEqual(["live"]);
  });

  it("a reconnect is a new stream at the new since", async () => {
    const f = streamingFetch();
    const t = createConversationTransport({ machine: "m", address: "a", token: () => "tok", fetch: f.fetch });
    t.events("events?since=3", () => {}, () => {});
    t.events("events?since=12", () => {}, () => {});
    await until(() => f.calls.length === 2);
    expect(f.calls.map((c) => c.url)).toEqual(["/api/mdp/m/a/events?since=3", "/api/mdp/m/a/events?since=12"]);
  });
});

/** A stand-in XMLHttpRequest the test drives by hand. */
class StubXhr {
  method = ""; url = ""; headers: Record<string, string> = {}; sent: unknown; responseType = ""; aborted = false;
  status = 0; responseText = ""; resHeaders: Record<string, string> = {};
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null; onerror: (() => void) | null = null; ontimeout: (() => void) | null = null; onabort: (() => void) | null = null;
  open(m: string, u: string) { this.method = m; this.url = u; }
  setRequestHeader(k: string, v: string) { this.headers[k.toLowerCase()] = v; }
  getResponseHeader(k: string) { return this.resHeaders[k.toLowerCase()] ?? null; }
  send(b: unknown) { this.sent = b; }
  abort() { this.aborted = true; this.onabort?.(); }
  answer(status: number, text: string, type = "application/json") { this.status = status; this.responseText = text; this.resHeaders["content-type"] = type; this.onload?.(); }
}

describe("upload", () => {
  const make = (extra: Partial<Parameters<typeof createConversationTransport>[0]> = {}) => {
    const xhrs: StubXhr[] = [];
    let n = 0;
    const t = createConversationTransport({ machine: "m 1", address: "t/1", token: () => "tok", fetch: vi.fn(), requestId: () => `id-${++n}`, xhr: () => { const x = new StubXhr(); xhrs.push(x); return x as unknown as XMLHttpRequest; }, ...extra });
    return { t, xhrs };
  };
  const blob = () => new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/jpeg" });

  it("posts the blob as it is to the proxy with the Bearer token, its type and a fresh X-Request-Id per try", async () => {
    const { t, xhrs } = make();
    const b = blob();
    const p = t.upload!("attachments?name=a%20b.jpg", b);
    const p2 = t.upload!("attachments?name=a%20b.jpg", b);
    expect(xhrs[0]!.method).toBe("POST");
    expect(xhrs[0]!.url).toBe("/api/mdp/m%201/t%2F1/attachments?name=a%20b.jpg");
    expect(xhrs[0]!.headers).toMatchObject({ authorization: "Bearer tok", "content-type": "image/jpeg", "x-request-id": "id-1" });
    expect(xhrs[1]!.headers["x-request-id"]).toBe("id-2");
    expect(xhrs[0]!.sent).toBe(b);
    xhrs[0]!.answer(201, "{}"); xhrs[1]!.answer(201, "{}");
    await Promise.all([p, p2]);
  });

  it("reports progress and resolves the answer as a Response (status, JSON body, content-type)", async () => {
    const { t, xhrs } = make();
    const seen: [number, number][] = [];
    const p = t.upload!("attachments?name=a.jpg", blob(), { onProgress: (s, tot) => seen.push([s, tot]) });
    xhrs[0]!.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 4 });
    xhrs[0]!.upload.onprogress!({ lengthComputable: false, loaded: 2, total: 0 });
    xhrs[0]!.upload.onprogress!({ lengthComputable: true, loaded: 3, total: 4 });
    xhrs[0]!.answer(201, JSON.stringify({ id: "x".repeat(32), size: 4 }));
    const r = await p;
    expect(seen).toEqual([[1, 4], [3, 4], [4, 4]]);
    expect(r).toBeInstanceOf(Response);
    expect(r.status).toBe(201);
    expect(r.headers.get("content-type")).toBe("application/json");
    expect(await r.json()).toEqual({ id: "x".repeat(32), size: 4 });
  });

  it("hands a refusal back as a Response, not a throw", async () => {
    const { t, xhrs } = make();
    const p = t.upload!("attachments?name=a", blob());
    xhrs[0]!.answer(413, JSON.stringify({ error: "too_large" }));
    const r = await p;
    expect(r.ok).toBe(false);
    expect(r.status).toBe(413);
    expect(await r.json()).toEqual({ error: "too_large" });
  });

  it("aborts the request when the signal fires, and rejects with an AbortError; an already-aborted signal sends nothing", async () => {
    const { t, xhrs } = make();
    const ac = new AbortController();
    const p = t.upload!("attachments?name=a", blob(), { signal: ac.signal });
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(xhrs[0]!.aborted).toBe(true);
    const done = new AbortController();
    done.abort();
    await expect(t.upload!("attachments?name=a", blob(), { signal: done.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(xhrs).toHaveLength(1);
  });

  it("a network failure rejects with a TypeError, like fetch", async () => {
    const { t, xhrs } = make();
    const p = t.upload!("attachments?name=a", blob());
    xhrs[0]!.onerror!();
    await expect(p).rejects.toBeInstanceOf(TypeError);
  });

  it("sends no Authorization without a token, and no content-type for an untyped blob", async () => {
    const { t, xhrs } = make({ token: () => null });
    const p = t.upload!("attachments?name=a", new Blob([new Uint8Array([1])]));
    expect(xhrs[0]!.headers.authorization).toBeUndefined();
    expect(xhrs[0]!.headers["content-type"]).toBeUndefined();
    xhrs[0]!.answer(401, "{}");
    expect((await p).status).toBe(401);
  });
});
