import { describe, expect, it } from "vitest";
import { allow, tagIn, tagOut } from "../../src/mdp/proxy.ts";
import { waitFor } from "../data/helpers.ts";
import { fakeSshSpawn } from "../web/helpers.ts";
import { mdpHost } from "./harness.ts";
import { HASH, StubDaemon } from "./stub.ts";

const json = { "Content-Type": "application/json" };
const post = (id: string | null, body: unknown = {}) => ({ method: "POST", headers: { ...json, ...(id ? { "X-Request-Id": id } : {}) }, body: JSON.stringify(body) });

async function setup() {
  const d = await new StubDaemon().start();
  d.known.add("sess-1");
  const h = await mdpHost({ daemon: d });
  return { d, h };
}

describe("the allow-list", () => {
  it("maps the viewer's session API paths and nothing else", () => {
    expect(allow("GET", "index")).toMatchObject({ sub: "index" });
    expect(allow("GET", "t/3")).toMatchObject({ sub: "t/3", query: ["rev"] });
    expect(allow("GET", "t/3.2")).toMatchObject({ sub: "t/3", rev: "2" });
    expect(allow("GET", `blob/${HASH}`)).toMatchObject({ sub: `blob/${HASH}`, blob: true });
    expect(allow("GET", "events")).toMatchObject({ stream: true, query: ["since"] });
    expect(allow("POST", "asks/toolu_01:a/answer")).toMatchObject({ sub: "asks/toolu_01:a/answer" });
    expect(allow("GET", "controls")).toMatchObject({ sub: "controls", query: [] });
    expect(allow("GET", "commands")).toMatchObject({ sub: "commands", query: [] });
    expect(allow("GET", "paths")).toMatchObject({ sub: "paths", query: ["q", "limit"] });
    expect(allow("POST", "stop")).toMatchObject({ sub: "stop" });
    expect(allow("POST", "controls")).toMatchObject({ sub: "controls" });
    for (const [m, p] of [["POST", "commands"], ["POST", "paths"], ["GET", "stop"], ["POST", "stop/x"], ["GET", "paths/x"], ["GET", "status"], ["GET", "s/abc"], ["GET", "../x"], ["GET", "t/x"], ["GET", "blob/short"], ["GET", "theme.css"], ["POST", "ingest"], ["POST", "ask"], ["POST", "index"], ["GET", "asks/x/answer"], ["POST", "asks/a/b/answer"], ["POST", "asks/a b/answer"]] as const) {
      expect(allow(m, p), `${m} ${p}`).toBeNull();
    }
  });

  it("etags name the session and only a matching tag comes back", () => {
    expect(tagOut("s1", '"7"')).toBe('"s1~7"');
    expect(tagOut("s1", 'W/"7"')).toBe('W/"s1~7"');
    expect(tagIn("s1", '"s1~7", "s2~9"')).toBe('"7"');
    expect(tagIn("s1", '"s2~7"')).toBeUndefined();
    expect(tagIn("s1", undefined)).toBeUndefined();
  });
});

describe("GET /api/mdp/:machine/:address/*", () => {
  it("forwards each allowed path to the terminal's own session, with the daemon's token and Host", async () => {
    const { d, h } = await setup();
    const paths: [string, RegExp][] = [
      ["index", /^\/api\/s\/sess-1\/index$/], ["t/1?rev=2", /^\/api\/s\/sess-1\/t\/1\?rev=2$/], ["t/1.2", /^\/api\/s\/sess-1\/t\/1\?rev=2$/],
      [`blob/${HASH}?full=1`, new RegExp(`^/api/s/sess-1/blob/${HASH}\\?full=1$`)], ["file?path=%2Fwork%2Fa.md", /^\/api\/s\/sess-1\/file\?path=%2Fwork%2Fa\.md$/],
      ["search?q=hello&in=prompts,code", /^\/api\/s\/sess-1\/search\?q=hello&in=prompts%2Ccode$/], ["draft", /^\/api\/s\/sess-1\/draft$/],
      ["controls", /^\/api\/s\/sess-1\/controls$/], ["commands", /^\/api\/s\/sess-1\/commands$/],
      ["paths?q=src%2Fa&limit=20&evil=1&in=x", /^\/api\/s\/sess-1\/paths\?q=src%2Fa&limit=20$/],
    ];
    for (const [p, expected] of paths) {
      const r = await h.call(`/api/mdp/testbox/t1/${p}`);
      expect(r.status, p).toBe(200);
      const last = d.requests.at(-1)!;
      expect(last.url, p).toMatch(expected);
      expect(last.method).toBe("GET");
      expect(last.headers.authorization).toBe(`Bearer ${d.token}`);
      expect(last.headers.host).toBe(`127.0.0.1:${d.port}`);
      expect(last.headers.cookie).toBeUndefined();
    }
  });

  it("needs a paired device", async () => {
    const { d, h } = await setup();
    const before = d.requests.length;
    expect((await fetch(`${h.base}/api/mdp/testbox/t1/index`)).status).toBe(401);
    expect((await fetch(`${h.base}/api/mdp/testbox/t1/index`, { headers: { Authorization: "Bearer nope" } })).status).toBe(401);
    expect(d.requests.length).toBe(before);
  });

  it("answers 404 and contacts no daemon for pages, documents, other routes, an unknown terminal or one without a session", async () => {
    const { d, h } = await setup();
    const before = d.requests.length;
    for (const p of ["testbox/t1/s/sess-1", "testbox/t1/status", "testbox/t1/theme.css", "testbox/t1/doc/x", "testbox/t1/ingest", "testbox/t1/..%2Fx", "testbox/t9/index"]) {
      expect((await h.call(`/api/mdp/${p}`)).status, p).toBe(404);
    }
    expect(d.requests.length).toBe(before);
  });

  it("ignores a session id the phone adds, in the query, a header or the path", async () => {
    const { d, h } = await setup();
    d.known.add("other");
    await h.call("/api/mdp/testbox/t1/index?session=other&sid=other", { headers: { "X-Session": "other" } });
    expect(d.requests.at(-1)!.url).toBe("/api/s/sess-1/index");
    expect((await h.call("/api/mdp/testbox/t1/other/index")).status).toBe(404);
    expect((await h.call("/api/mdp/testbox/t1/s/other/index")).status).toBe(404);
  });

  it("filters response headers: no cookie, no token; blobs keep their truncation header and immutable caching", async () => {
    const { d, h } = await setup();
    const r = await h.call("/api/mdp/testbox/t1/index");
    expect(r.headers.get("set-cookie")).toBeNull();
    expect(r.headers.get("etag")).toBe('"sess-1~3"');
    expect(r.headers.get("content-type")).toContain("application/json");
    const b = await h.call(`/api/mdp/testbox/t1/blob/${HASH}`);
    expect(await b.text()).toBe("blob text");
    expect(b.headers.get("x-mdp-truncated")).toBe("99999");
    expect(b.headers.get("cache-control")).toContain("immutable");
    expect(b.headers.get("set-cookie")).toBeNull();
    const t = await h.call("/api/mdp/testbox/t1/t/1?rev=7");
    expect(t.headers.get("cache-control")).not.toContain("immutable");
    // the token appears in no header and no body
    for (const res of [r, b, t]) {
      expect([...res.headers.values()].join("\n")).not.toContain(d.token);
    }
    expect(JSON.stringify(await t.json())).not.toContain(d.token);
  });

  it("revalidates with the session's own etag, and drops one from another session", async () => {
    const { d, h } = await setup();
    await h.call("/api/mdp/testbox/t1/index", { headers: { "If-None-Match": '"sess-1~3"' } });
    expect(d.requests.at(-1)!.headers["if-none-match"]).toBe('"3"');
    await h.call("/api/mdp/testbox/t1/index", { headers: { "If-None-Match": '"zzz~3"' } });
    expect(d.requests.at(-1)!.headers["if-none-match"]).toBeUndefined();
  });

  it("a daemon 404 passes through; mdp missing or unreachable is a 503 that says why", async () => {
    const { d, h } = await setup();
    d.known.delete("sess-1");
    expect((await h.call("/api/mdp/testbox/t1/index")).status).toBe(404);
    const none = await mdpHost({ daemon: null });
    const r = await none.call("/api/mdp/testbox/t1/index");
    expect(r.status).toBe(503);
    expect((await r.json()).error).toMatch(/not installed/);
  });

  it("a terminal with no session has none to serve", async () => {
    const d = await new StubDaemon().start();
    const { claude } = await import("./harness.ts");
    const h = await mdpHost({ daemon: d, terminals: [claude("t1", null)] });
    expect((await h.call("/api/mdp/testbox/t1/index")).status).toBe(404);
    expect(d.requests).toHaveLength(0);
  });
});

describe("POST writes", () => {
  it("forward draft, submit and answer with the daemon's X-MDP header, and need a request id", async () => {
    const { d, h } = await setup();
    for (const [p, body] of [["draft", { text: "hi", base: 0 }], ["submit", { mode: "submit" }], ["asks/toolu_1/answer", { answer: { choice: "allow_once" }, from: "phone" }]] as const) {
      const r = await h.call(`/api/mdp/testbox/t1/${p}`, post(`id-${p}`, body));
      expect(r.status, p).toBe(200);
      const last = d.requests.at(-1)!;
      expect(last.url).toBe(`/api/s/sess-1/${p}`);
      expect(last.method).toBe("POST");
      expect(JSON.parse(last.body)).toEqual(body);
      expect(last.headers["x-mdp"]).toBe("1");
      expect(last.headers.authorization).toBe(`Bearer ${d.token}`);
      expect(last.headers["x-request-id"]).toBeUndefined();
    }
    const before = d.requests.length;
    expect((await h.call("/api/mdp/testbox/t1/submit", post(null))).status).toBe(400);
    expect(d.requests.length).toBe(before);
  });

  it("forwards stop and controls with the token and x-mdp, refuses them without a request id, and de-duplicates a retried Stop", async () => {
    const { d, h } = await setup();
    for (const [p, body] of [["stop", {}], ["controls", { set: { mode: "plan" } }]] as const) {
      const r = await h.call(`/api/mdp/testbox/t1/${p}`, post(`id-${p}`, body));
      expect(r.status, p).toBe(200);
      const last = d.requests.at(-1)!;
      expect(last.url).toBe(`/api/s/sess-1/${p}`);
      expect(last.method).toBe("POST");
      expect(JSON.parse(last.body)).toEqual(body);
      expect(last.headers["x-mdp"]).toBe("1");
      expect(last.headers.authorization).toBe(`Bearer ${d.token}`);
      const before = d.requests.length;
      expect((await h.call(`/api/mdp/testbox/t1/${p}`, post(null, body))).status, p).toBe(400);
      expect(d.requests.length).toBe(before);
    }
    const a = await h.call("/api/mdp/testbox/t1/stop", post("s1"));
    const b = await h.call("/api/mdp/testbox/t1/stop", post("s1"));
    expect(await b.json()).toEqual(await a.json());
    expect(d.hits(/stop$/)).toHaveLength(2); // "id-stop" above, and "s1" once
  });

  it("a retried send with the same request id is delivered once, and both answers are the same", async () => {
    const { d, h } = await setup();
    const a = await h.call("/api/mdp/testbox/t1/submit", post("r1", { text: "go" }));
    const b = await h.call("/api/mdp/testbox/t1/submit", post("r1", { text: "go" }));
    expect(a.status).toBe(200);
    expect(await b.json()).toEqual(await a.json());
    expect(d.hits(/submit$/)).toHaveLength(1);
    await h.call("/api/mdp/testbox/t1/submit", post("r2", { text: "go" }));
    expect(d.hits(/submit$/)).toHaveLength(2);
  });

  it("passes the daemon's refusals through (409 already answered, 410 closed, 422, 503 no waiter), and keeps a real answer but not a 5xx", async () => {
    const { d, h } = await setup();
    for (const [status, error] of [[409, "already_answered"], [410, "closed"], [422, "not_answerable"]] as const) {
      d.answers["POST asks/:id/answer"] = [status, { error }];
      const r = await h.call("/api/mdp/testbox/t1/asks/toolu_1/answer", post(`id-${status}`, { answer: {}, from: "phone" }));
      expect(r.status).toBe(status);
      expect(await r.json()).toEqual({ error });
    }
    d.answers["POST asks/:id/answer"] = [503, { error: "no_waiter" }];
    const r1 = await h.call("/api/mdp/testbox/t1/asks/toolu_1/answer", post("w1", { answer: {}, from: "phone" }));
    expect(r1.status).toBe(503);
    delete d.answers["POST asks/:id/answer"];
    const r2 = await h.call("/api/mdp/testbox/t1/asks/toolu_1/answer", post("w1", { answer: {}, from: "phone" }));
    expect(r2.status).toBe(200); // the same id after a 503: it runs again
  });

  it("keeps the 64 KiB body limit", async () => {
    const { d, h } = await setup();
    const r = await h.call("/api/mdp/testbox/t1/draft", post("big", { text: "x".repeat(70 * 1024), base: 0 }));
    expect(r.status).toBe(413);
    expect(d.hits(/draft$/)).toHaveLength(0);
  });
});

describe("events", () => {
  it("streams live chunks within a second, passes since, and closes upstream when the phone leaves", async () => {
    const { d, h } = await setup();
    const ac = new AbortController();
    const r = await h.call("/api/mdp/testbox/t1/events?since=5", { signal: ac.signal });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/event-stream");
    expect(d.requests.at(-1)!.url).toBe("/api/s/sess-1/events?since=5");
    const reader = r.body!.getReader();
    const dec = new TextDecoder();
    let text = "";
    const readUntil = async (needle: string, ms: number) => {
      const end = Date.now() + ms;
      while (!text.includes(needle)) {
        if (Date.now() > end) throw new Error(`no ${needle} in ${ms} ms: ${text}`);
        const { value, done } = await Promise.race([reader.read(), new Promise<{ value: undefined; done: true }>((res) => setTimeout(() => res({ value: undefined, done: true }), 50))]);
        if (value) text += dec.decode(value);
        if (done && !value) continue;
      }
    };
    await readUntil("event: index", 1000);
    const t0 = Date.now();
    d.emit("live", { n: 2, items: ["streaming"] });
    await readUntil("streaming", 1000);
    expect(Date.now() - t0).toBeLessThan(1000);
    ac.abort();
    await waitFor(() => d.streamsClosed === 1 && d.streams.size === 0, 5000);
  });
});

describe("a remote machine", () => {
  it("is reached through its own daemon over the tunnel, addressed either way", async () => {
    const d = await new StubDaemon().start();
    const r = await new StubDaemon().start();
    r.known.add("sess-r");
    const calls: { cmd: string; args: string[] }[] = [];
    const h = await mdpHost({ daemon: d, remote: r, spawn: fakeSshSpawn(calls) });
    const a = await h.call("/api/mdp/devbox/t1/index");
    expect(a.status).toBe(200);
    expect(r.requests.at(-1)!.url).toBe("/api/s/sess-r/index");
    expect(r.requests.at(-1)!.headers.authorization).toBe(`Bearer ${r.token}`);
    expect(d.requests).toHaveLength(0);
    expect(calls.some((c) => c.cmd === "ssh" && c.args.includes("me@devbox"))).toBe(true);
    const b = await h.call(`/api/mdp/testbox/${encodeURIComponent("devbox/t1")}/index`);
    expect(b.status).toBe(200);
    expect(r.requests.at(-1)!.url).toBe("/api/s/sess-r/index");
  });

  it("devbox without mdp has no conversations while this computer does", async () => {
    const d = await new StubDaemon().start();
    d.known.add("sess-1");
    const h = await mdpHost({ daemon: d, remote: null });
    expect((await h.call("/api/mdp/testbox/t1/index")).status).toBe(200);
    expect((await h.call("/api/mdp/devbox/t1/index")).status).toBe(503);
  });
});
