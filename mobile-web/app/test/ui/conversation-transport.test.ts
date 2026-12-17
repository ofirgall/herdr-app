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
