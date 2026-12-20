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
    const id = "0123456789abcdef0123456789abcdef";
    expect(allow("POST", "attachments")).toMatchObject({ sub: "attachments", query: ["name"] });
    expect(allow("GET", `attachments/${id}`)).toMatchObject({ sub: `attachments/${id}`, blob: true, attachment: true });
    for (const [m, p] of [["DELETE", `attachments/${id}`], ["POST", `attachments/${id}`], ["GET", "attachments"], ["GET", "attachments/short"], ["GET", `attachments/${id.toUpperCase()}`], ["GET", `attachments/${id}0`], ["GET", `attachments/${id}/x`], ["POST", "attachments/"], ["PUT", "attachments"]] as const) {
      expect(allow(m, p), `${m} ${p}`).toBeNull();
    }
    expect(allow("POST", "controls")).toMatchObject({ sub: "controls" });
    for (const [m, p] of [["POST", "commands"], ["POST", "paths"], ["GET", "stop"], ["POST", "stop/x"], ["GET", "paths/x"], ["GET", "status"], ["GET", "s/abc"], ["GET", "../x"], ["GET", "t/x"], ["GET", "blob/short"], ["GET", "theme.css"], ["POST", "ingest"], ["POST", "ask"], ["POST", "index"], ["GET", "asks/x/answer"], ["POST", "asks/a/b/answer"], ["POST", "asks/a b/answer"]] as const) {
      expect(allow(m, p), `${m} ${p}`).toBeNull();
    }
  });

  it("allows the review's change routes with their own query keys, GET only", () => {
    expect(allow("GET", "changes/t/3")).toMatchObject({ sub: "changes/t/3", query: ["rev", "path", "full", "ctx"] });
    expect(allow("GET", "changes/t/3.2")).toMatchObject({ sub: "changes/t/3", rev: "2" });
    expect(allow("GET", "changes/file")).toMatchObject({ sub: "changes/file", query: ["path", "ctx"] });
    expect(allow("GET", "git")).toMatchObject({ sub: "git", query: ["base"] });
    expect(allow("GET", "git/file")).toMatchObject({ sub: "git/file", query: ["base", "path", "full", "ctx"] });
    expect(allow("GET", "changes/t/3")).not.toHaveProperty("blob");
    for (const [m, p] of [["POST", "changes/t/3"], ["POST", "changes/file"], ["POST", "git"], ["POST", "git/file"], ["DELETE", "git"], ["GET", "git/anything-else"], ["GET", "git/file/x"], ["GET", "git/"], ["GET", "changes"], ["GET", "changes/"], ["GET", "changes/t/x"], ["GET", "changes/t/3.x"], ["GET", "changes/t/3.2.1"], ["GET", "changes/t/3/x"], ["GET", "changes/file/x"], ["GET", "changes/other"], ["GET", "git/../index"]] as const) {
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

  it("forwards the change routes with only their own query keys", async () => {
    const { d, h } = await setup();
    const cases: [string, RegExp][] = [
      ["changes/t/4?rev=2&path=src%2Fa.ts&full=1&ctx=all&evil=1", /^\/api\/s\/sess-1\/changes\/t\/4\?rev=2&path=src%2Fa\.ts&full=1&ctx=all$/],
      ["changes/t/4.2?path=a.ts", /^\/api\/s\/sess-1\/changes\/t\/4\?path=a\.ts&rev=2$/],
      ["changes/file?path=a.ts&ctx=all&full=1", /^\/api\/s\/sess-1\/changes\/file\?path=a\.ts&ctx=all$/],
      ["git?base=branch&path=x", /^\/api\/s\/sess-1\/git\?base=branch$/],
      ["git", /^\/api\/s\/sess-1\/git$/],
      ["git/file?base=head&path=a%2Fb.ts&full=1&ctx=all&rev=3", /^\/api\/s\/sess-1\/git\/file\?base=head&path=a%2Fb\.ts&full=1&ctx=all$/],
    ];
    for (const [p, expected] of cases) {
      const r = await h.call(`/api/mdp/testbox/t1/${p}`);
      expect(r.status, p).toBe(200);
      expect(d.requests.at(-1)!.url, p).toMatch(expected);
      expect(d.requests.at(-1)!.method).toBe("GET");
    }
    const before = d.requests.length;
    for (const p of ["git/anything-else", "git/file/x", "changes/t/x"]) expect((await h.call(`/api/mdp/testbox/t1/${p}`)).status, p).toBe(404);
    for (const p of ["git", "git/file", "changes/file", "changes/t/1"]) expect((await h.call(`/api/mdp/testbox/t1/${p}`, { method: "POST", headers: { "X-Request-Id": "x", "Content-Type": "application/json" }, body: "{}" })).status, p).toBe(404);
    expect(d.requests.length).toBe(before);
  });

  it("revalidates a sealed turn's changes instead of caching them as immutable (the url names the terminal)", async () => {
    const { h } = await setup();
    const r = await h.call("/api/mdp/testbox/t1/changes/t/1.7");
    expect(r.headers.get("cache-control")).not.toContain("immutable");
    expect(r.headers.get("etag")).toBe('"sess-1~c1"');
  });

  it("passes the index with its protocol field unchanged", async () => {
    const { d, h } = await setup();
    d.answers["GET index"] = [200, { seq: 9, turns: [], protocol: { major: 1, minor: 1 } }];
    const body = await (await h.call("/api/mdp/testbox/t1/index")).json();
    expect(body).toEqual({ seq: 9, turns: [], protocol: { major: 1, minor: 1 } });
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

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 255, 128]), Buffer.from("png-bytes")]);
const bin = (n: number) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + (i >> 8)) & 255; return b; };
const upload = (id: string | null, body: Buffer, o: { type?: string } = {}) => ({
  method: "POST", headers: { "Content-Type": o.type ?? "application/octet-stream", ...(id ? { "X-Request-Id": id } : {}) }, body: new Uint8Array(body),
});
const A = "/api/mdp/testbox/t1/attachments";

describe("attachments", () => {
  it("sends a 3 MiB binary body byte-identical to the daemon's session route, with the token, x-mdp and the type", async () => {
    const { d, h } = await setup();
    const body = bin(3 * 1024 * 1024);
    const r = await h.call(`${A}?name=wiring%20%231.png&evil=1`, upload("u1", body, { type: "image/png" }));
    expect(r.status).toBe(201);
    const j = await r.json();
    expect(j).toMatchObject({ name: "wiring #1.png", size: body.length });
    const last = d.hits(/attachments$/).at(-1)!;
    expect(last.url).toBe("/api/s/sess-1/attachments?name=wiring+%231.png");
    expect(last.method).toBe("POST");
    expect(last.raw.equals(body)).toBe(true);
    expect(last.headers["content-type"]).toBe("image/png");
    expect(last.headers["content-length"]).toBe(String(body.length));
    expect(last.headers["x-mdp"]).toBe("1");
    expect(last.headers.authorization).toBe(`Bearer ${d.token}`);
    expect(last.headers["x-request-id"]).toBeUndefined();
    expect(r.headers.get("set-cookie")).toBeNull();
  });

  it("answers a retry with the same request id from the cache, without a second upload", async () => {
    const { d, h } = await setup();
    const a = await h.call(`${A}?name=a.png`, upload("same", PNG, { type: "image/png" }));
    const b = await h.call(`${A}?name=a.png`, upload("same", PNG, { type: "image/png" }));
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(await b.json()).toEqual(await a.json());
    expect(d.hits(/attachments$/)).toHaveLength(1);
    await h.call(`${A}?name=a.png`, upload("other", PNG, { type: "image/png" }));
    expect(d.hits(/attachments$/)).toHaveLength(2);
  });

  it("does not keep a 5xx answer, so the same id uploads again; keeps a 4xx", async () => {
    const { d, h } = await setup();
    d.answers["POST attachments"] = [503, { error: "busy" }];
    expect((await h.call(`${A}?name=a`, upload("w1", PNG))).status).toBe(503);
    delete d.answers["POST attachments"];
    expect((await h.call(`${A}?name=a`, upload("w1", PNG))).status).toBe(201);
    d.answers["POST attachments"] = [415, { error: "unsupported", reason: "video" }];
    const r = await h.call(`${A}?name=a`, upload("w2", PNG));
    expect(r.status).toBe(415);
    expect(await r.json()).toEqual({ error: "unsupported", reason: "video" });
    delete d.answers["POST attachments"];
    expect((await h.call(`${A}?name=a`, upload("w2", PNG))).status).toBe(415);
    expect(d.hits(/attachments$/)).toHaveLength(3);
  });

  it("refuses a body over 20 MiB + 64 KiB with 413 (drained, so the phone sees the answer) and never contacts the daemon", async () => {
    const { d, h } = await setup();
    const r = await h.call(`${A}?name=big.bin`, upload("big", Buffer.alloc(21 * 1024 * 1024, 7)));
    expect(r.status).toBe(413);
    expect(d.hits(/attachments$/)).toHaveLength(0);
    // 20 MiB exactly is the daemon's to judge: it passes through.
    const ok = await h.call(`${A}?name=max.bin`, upload("max", Buffer.alloc(20 * 1024 * 1024, 7)));
    expect(ok.status).toBe(201);
  });

  it("needs X-Request-Id, and a paired device", async () => {
    const { d, h } = await setup();
    expect((await h.call(`${A}?name=a`, upload(null, PNG))).status).toBe(400);
    expect((await fetch(h.base + `${A}?name=a`, { method: "POST", body: new Uint8Array(PNG) })).status).toBe(401);
    expect(d.hits(/attachments$/)).toHaveLength(0);
  });

  it("keeps POST draft on the JSON path with its 64 KiB limit", async () => {
    const { d, h } = await setup();
    expect((await h.call("/api/mdp/testbox/t1/draft", post("dj", { text: "ok", base: 0 }))).status).toBe(200);
    expect(JSON.parse(d.hits(/draft$/).at(-1)!.body)).toEqual({ text: "ok", base: 0 });
    expect((await h.call("/api/mdp/testbox/t1/draft", post("dbig", { text: "x".repeat(70 * 1024), base: 0 }))).status).toBe(413);
    expect(d.hits(/draft$/)).toHaveLength(1);
  });

  it("refuses DELETE and other attachment forms with no daemon contact", async () => {
    const { d, h } = await setup();
    const id = "0123456789abcdef0123456789abcdef";
    const before = d.requests.length;
    expect((await h.call(`${A}/${id}`, { method: "DELETE", headers: { "X-Request-Id": "x" } })).status).toBeGreaterThanOrEqual(404);
    expect((await h.call(`${A}/nothex`)).status).toBe(404);
    expect((await h.call(`${A}/${id}`, post("p", {}))).status).toBe(404);
    expect(d.requests.length).toBe(before);
  });

  it("serves a stored image and a PDF back with their headers and exact bytes, and nothing else the daemon sets", async () => {
    const { h } = await setup();
    const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), bin(5000)]);
    for (const [bytes, type, name] of [[PNG, "image/png", "wiring.png"], [pdf, "application/pdf", "spec.pdf"]] as const) {
      const up = await (await h.call(`${A}?name=${name}`, upload(`up-${name}`, bytes, { type }))).json();
      const r = await h.call(`${A}/${up.id}`);
      expect(r.status).toBe(200);
      expect(Buffer.from(await r.arrayBuffer()).equals(bytes)).toBe(true);
      expect(r.headers.get("content-type")).toBe(type);
      expect(r.headers.get("content-disposition")).toBe(`inline; filename="${name}"`);
      expect(r.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      expect(r.headers.get("content-length")).toBe(String(bytes.length));
      expect(r.headers.get("cache-control")).toContain("immutable");
      expect(r.headers.get("set-cookie")).toBeNull();
      expect(r.headers.get("x-secret")).toBeNull();
    }
    expect((await h.call(`${A}/${"0".repeat(32)}`)).status).toBe(404);
  });

  it("passes submit's attachments through unchanged", async () => {
    const { d, h } = await setup();
    const body = { mode: "submit", text: "look", attachments: ["0123456789abcdef0123456789abcdef", "fedcba9876543210fedcba9876543210"] };
    expect((await h.call("/api/mdp/testbox/t1/submit", post("sub", body))).status).toBe(200);
    expect(JSON.parse(d.hits(/submit$/).at(-1)!.body)).toEqual(body);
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
    d.emit("worktree", {});
    await readUntil("event: worktree", 1000);
    expect(text).toContain("event: worktree\ndata: {}");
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
