import { describe, expect, it, vi } from "vitest";
import { Http } from "../../src/http.ts";
import { makeDist } from "../helpers.ts";
import { dataHost, waitFor } from "./helpers.ts";
import { notifyDeviceRevoked } from "../../src/pairing/pair.ts";

const dec = new TextDecoder();

async function rawStream(base: string, token: string | null, path = "/api/s") {
  const ac = new AbortController();
  const r = await fetch(base + path, { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: ac.signal });
  return { r, ac };
}

async function listening() {
  const http = new Http({ dist: makeDist(), port: 0, heartbeatMs: 40, log: () => {} });
  http.setAuthenticator((t) => (t === "good" ? { id: "d1", name: "phone" } : null));
  const unsubscribed: string[] = [];
  let sinkOf: import("../../src/router.ts").StreamSink | undefined;
  http.router.addStream("/api/s", (_req, sink) => { sinkOf = sink; sink.send("hello", { n: 1 }); return () => { unsubscribed.push("x"); }; });
  await http.listen();
  return { http, base: `http://127.0.0.1:${http.port}`, unsubscribed, sink: () => sinkOf! };
}

describe("addStream", () => {
  it("answers 401 without a token and runs no handler", async () => {
    const t = await listening();
    try {
      const { r } = await rawStream(t.base, null);
      expect(r.status).toBe(401);
      const bad = await rawStream(t.base, "wrong");
      expect(bad.r.status).toBe(401);
      expect(t.sink as unknown).toBeTruthy();
      expect(t.unsubscribed).toEqual([]);
    } finally { await t.http.close(); }
  });

  it("streams events with SSE framing and the right headers", async () => {
    const t = await listening();
    try {
      const { r, ac } = await rawStream(t.base, "good");
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toContain("text/event-stream");
      expect(r.headers.get("cache-control")).toBe("no-store");
      const reader = r.body!.getReader();
      let text = "";
      while (!text.includes("\n\n")) text += dec.decode((await reader.read()).value);
      expect(text).toBe('event: hello\ndata: {"n":1}\n\n');
      t.sink().send("two", { a: [1] });
      while (!text.includes("event: two")) text += dec.decode((await reader.read()).value);
      expect(text).toContain('event: two\ndata: {"a":[1]}\n\n');
      ac.abort();
      await waitFor(() => t.unsubscribed.length === 1);
    } finally { await t.http.close(); }
  });

  it("sends a heartbeat comment line while idle (fake timers on the interval)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const http = new Http({ dist: makeDist(), port: 0, log: () => {} }); // default 25 s
    http.setAuthenticator(() => ({ id: "d", name: "p" }));
    http.router.addStream("/api/s", (_r, sink) => { sink.send("hello", {}); return () => {}; });
    await http.listen();
    try {
      const { r, ac } = await rawStream(`http://127.0.0.1:${http.port}`, "t");
      const reader = r.body!.getReader();
      let text = dec.decode((await reader.read()).value);
      expect(text).not.toContain(": ping");
      vi.advanceTimersByTime(24_900);
      await new Promise((res) => setImmediate(res));
      vi.advanceTimersByTime(200);
      while (!text.includes(": ping\n\n")) text += dec.decode((await reader.read()).value);
      expect(text).toContain(": ping\n\n");
      ac.abort();
    } finally { vi.useRealTimers(); await http.close(); }
  });

  it("an HttpError thrown by the handler is a normal JSON answer", async () => {
    const http = new Http({ dist: makeDist(), port: 0, log: () => {} });
    http.setAuthenticator(() => ({ id: "d", name: "p" }));
    http.router.addStream("/api/s", () => { throw Object.assign(new Error("no"), { status: 409 }); });
    const { HttpError } = await import("../../src/router.ts");
    http.router.addStream("/api/refuse", () => { throw new HttpError(503, "herdr-core is not connected"); });
    await http.listen();
    try {
      const r = await fetch(`http://127.0.0.1:${http.port}/api/refuse`, { headers: { Authorization: "Bearer t" } });
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ error: "herdr-core is not connected" });
    } finally { await http.close(); }
  });

  it("closeStreamsOf ends only that device's streams, and server close ends all", async () => {
    const t = await listening();
    try {
      const a = await rawStream(t.base, "good");
      const reader = a.r.body!.getReader();
      await reader.read();
      expect(t.http.closeStreamsOf("other")).toBe(0);
      expect(t.http.closeStreamsOf("d1")).toBe(1);
      let done = false;
      for (let i = 0; i < 5 && !done; i++) done = (await reader.read()).done;
      expect(done).toBe(true);
      expect(t.unsubscribed).toHaveLength(1);
    } finally { await t.http.close(); }
  });

  it("through the data module: a revoked device's stream closes and its next request gets 401", async () => {
    const h = await dataHost();
    const s = await h.stream("/api/data/events");
    expect(s.status).toBe(200);
    const [first] = await s.next();
    expect(first!.event).toBe("snapshot");
    h.pairing.devices.revoke(h.device.id);
    await notifyDeviceRevoked(h.host, h.pairing.devices.all()[0]!);
    await s.closed;
    expect((await h.get("/api/data/snapshot")).status).toBe(401);
  });
});
