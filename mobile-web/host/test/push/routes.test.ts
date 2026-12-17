import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { controlCall } from "../../src/control.ts";
import { Host } from "../../src/host.ts";
import { pushModule } from "../../src/push/index.ts";
import { notifyDeviceRevoked } from "../../src/pairing/pair.ts";
import { State } from "../../src/state.ts";
import { fakeCore, makeDist, tmpDir } from "../helpers.ts";
import { FakeBrowser, FakePushService } from "./push-helpers.ts";

const hosts: Host[] = [];
afterEach(async () => { for (const h of hosts.splice(0)) await h.shutdown(); });

const TOKENS: Record<string, { id: string; name: string }> = { tokA: { id: "A", name: "Phone" }, tokB: { id: "B", name: "Tablet" } };

async function startHost(dir: string) {
  const host = new Host({ state: new State({ dir }), port: 0, dist: makeDist(), coreTransport: () => fakeCore().connect(), log: () => {}, modules: [pushModule] });
  host.http.setAuthenticator((t) => TOKENS[t] ?? null);
  await host.start();
  hosts.push(host);
  const base = `http://127.0.0.1:${host.http.port}`;
  const api = async (method: string, path: string, token: string | null, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };
  const call = <T = any>(cmd: string, args?: unknown) => controlCall<T>(host.state.path("control.sock"), cmd, args);
  return { host, api, call };
}

describe("keys", () => {
  it("makes VAPID keys on first start and keeps them across a restart; the key route serves the public one", async () => {
    const dir = tmpDir();
    const a = await startHost(dir);
    const key = (await a.api("GET", "/api/push/key", "tokA")).json.publicKey;
    expect(key).toMatch(/^[\w-]{80,}$/);
    const saved = JSON.parse(readFileSync(join(dir, "vapid.json"), "utf8"));
    expect(saved.publicKey).toBe(key);
    expect(saved.subject).toMatch(/^mailto:herdr-mobile@.+/);
    expect(typeof saved.privateKey).toBe("string");
    expect(typeof saved.createdAt).toBe("number");
    if (process.platform !== "win32") expect(statSync(join(dir, "vapid.json")).mode & 0o777).toBe(0o600);
    await a.host.shutdown();
    const b = await startHost(dir);
    expect((await b.api("GET", "/api/push/key", "tokA")).json.publicKey).toBe(key);
  });

  it("push routes need a device token", async () => {
    const { api } = await startHost(tmpDir());
    expect((await api("GET", "/api/push/key", null)).status).toBe(401);
    expect((await api("GET", "/api/push/prefs", "nope")).status).toBe(401);
  });

  it("push-keys <subject> changes only the subject; --force makes new keys and drops every subscription", async () => {
    const dir = tmpDir();
    const { api, call } = await startHost(dir);
    const key = (await api("GET", "/api/push/key", "tokA")).json.publicKey;
    const sub = { endpoint: "https://push.example/x", keys: new FakeBrowser().keys() };
    await api("POST", "/api/push/subscribe", "tokA", { subscription: sub, userAgent: "UA" });
    await api("PUT", "/api/push/prefs", "tokA", { finished: true });

    expect((await call("push-keys", { subject: "mailto:me@example.com" })).subject).toBe("mailto:me@example.com");
    expect(JSON.parse(readFileSync(join(dir, "vapid.json"), "utf8"))).toMatchObject({ publicKey: key, subject: "mailto:me@example.com" });
    await expect(call("push-keys", { subject: "me@example.com" })).rejects.toThrow(/mailto/);
    expect((await call("status")).pushSubscriptions).toBe(1);

    const r = await call("push-keys", { force: true });
    expect(r).toMatchObject({ regenerated: true, droppedSubscriptions: 1 });
    expect(r.publicKey).not.toBe(key);
    expect((await api("GET", "/api/push/key", "tokA")).json.publicKey).toBe(r.publicKey);
    expect((await call("status")).pushSubscriptions).toBe(0);
    expect((await api("GET", "/api/push/prefs", "tokA")).json.finished).toBe(true);
  });

  it("settings.json can set the contact subject used for sending", async () => {
    const dir = tmpDir();
    const { call } = await startHost(dir);
    expect((await call("push-keys", {})).subject).toMatch(/^mailto:herdr-mobile@/);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ pushSubject: "https://example.com/contact" }));
    expect((await call("push-keys", {})).subject).toBe("https://example.com/contact");
  });
});

describe("subscriptions and prefs", () => {
  it("prefs default to needsYou on, finished off, hideText off; they are saved per device", async () => {
    const dir = tmpDir();
    const { api } = await startHost(dir);
    expect((await api("GET", "/api/push/prefs", "tokA")).json).toEqual({ needsYou: true, finished: false, hideText: false, commandDone: true, ezJobs: true });
    expect((await api("PUT", "/api/push/prefs", "tokA", { finished: true, hideText: true })).json).toEqual({ needsYou: true, finished: true, hideText: true, commandDone: true, ezJobs: true });
    expect((await api("PUT", "/api/push/prefs", "tokA", { needsYou: false })).json).toEqual({ needsYou: false, finished: true, hideText: true, commandDone: true, ezJobs: true });
    expect((await api("GET", "/api/push/prefs", "tokB")).json).toEqual({ needsYou: true, finished: false, hideText: false, commandDone: true, ezJobs: true });
    expect((await api("PUT", "/api/push/prefs", "tokA", { finished: "yes" })).status).toBe(400);
    expect((await api("PUT", "/api/push/prefs", "tokA", { commandDone: "no" })).status).toBe(400);
  });

  it("commandDone and ezJobs are accepted, saved per device and independent", async () => {
    const { api } = await startHost(tmpDir());
    expect((await api("PUT", "/api/push/prefs", "tokA", { commandDone: false })).json).toMatchObject({ commandDone: false, ezJobs: true });
    expect((await api("PUT", "/api/push/prefs", "tokA", { ezJobs: false })).json).toMatchObject({ commandDone: false, ezJobs: false });
    expect((await api("GET", "/api/push/prefs", "tokB")).json).toMatchObject({ commandDone: true, ezJobs: true });
  });

  it("a record stored before commandDone and ezJobs reads them as on and is not rewritten", async () => {
    const dir = tmpDir();
    const file = join(dir, "subscriptions.json");
    mkdirSync(dir, { recursive: true });
    const old = JSON.stringify({ subscriptions: {}, prefs: { A: { needsYou: false, finished: true, hideText: true } } });
    writeFileSync(file, old);
    const { api } = await startHost(dir);
    expect((await api("GET", "/api/push/prefs", "tokA")).json).toEqual({ needsYou: false, finished: true, hideText: true, commandDone: true, ezJobs: true });
    expect(readFileSync(file, "utf8")).toBe(old);
  });

  it("subscribe stores per device, replaces the same endpoint, and unsubscribe removes it", async () => {
    const dir = tmpDir();
    const { api, call } = await startHost(dir);
    const keys = new FakeBrowser().keys();
    const sub = { endpoint: "https://push.example/x", keys };
    expect((await api("POST", "/api/push/subscribe", "tokA", { subscription: sub, userAgent: "UA1" })).json).toEqual({ ok: true });
    await api("POST", "/api/push/subscribe", "tokA", { subscription: sub, userAgent: "UA2" });
    await api("POST", "/api/push/subscribe", "tokA", { subscription: { endpoint: "https://push.example/y", keys }, userAgent: "UA3" });
    const saved = JSON.parse(readFileSync(join(dir, "subscriptions.json"), "utf8"));
    expect(saved.subscriptions.A.map((s: any) => [s.endpoint, s.userAgent])).toEqual([["https://push.example/x", "UA2"], ["https://push.example/y", "UA3"]]);
    expect(saved.subscriptions.A[0]).toMatchObject({ keys, lastOkAt: null });
    expect(saved.subscriptions.A[0].createdAt).toBeTypeOf("number");
    expect((await call("status")).push).toBe(true);

    expect((await api("POST", "/api/push/unsubscribe", "tokA", { endpoint: sub.endpoint })).json).toEqual({ ok: true, removed: true });
    expect((await api("POST", "/api/push/unsubscribe", "tokB", { endpoint: "https://push.example/y" })).json.removed).toBe(false);
    expect((await call("status")).pushSubscriptions).toBe(1);
    expect((await api("POST", "/api/push/subscribe", "tokA", { subscription: { endpoint: "x" } })).status).toBe(400);
  });

  it("the badge route answers with this device's count of waiting agents", async () => {
    const { api } = await startHost(tmpDir());
    expect((await api("GET", "/api/push/badge", "tokA")).json).toEqual({ count: 0 });
  });

  it("revoking a device (the host hook) drops its subscriptions and prefs", async () => {
    const dir = tmpDir();
    const { host, api, call } = await startHost(dir);
    await api("POST", "/api/push/subscribe", "tokA", { subscription: { endpoint: "https://push.example/x", keys: new FakeBrowser().keys() }, userAgent: "UA" });
    await api("POST", "/api/push/subscribe", "tokB", { subscription: { endpoint: "https://push.example/y", keys: new FakeBrowser().keys() }, userAgent: "UA" });
    await api("PUT", "/api/push/prefs", "tokA", { hideText: true });
    // the pairing module's revoke runs these hooks after the token is dead
    await notifyDeviceRevoked(host, { id: "A", name: "Phone" } as any);
    expect((await call("status")).pushSubscriptions).toBe(1);
    expect((await api("GET", "/api/push/prefs", "tokA")).json.hideText).toBe(false);
  });
});

describe("push-test", () => {
  it("sends to every subscription and reports each result", async () => {
    const service = await new FakePushService().start();
    try {
      const { api, call } = await startHost(tmpDir());
      const b = new FakeBrowser();
      await api("POST", "/api/push/subscribe", "tokA", { subscription: { endpoint: service.endpoint("one"), keys: b.keys() }, userAgent: "Mozilla/5.0 (iPhone) Safari/604.1" });
      await api("POST", "/api/push/subscribe", "tokB", { subscription: { endpoint: service.endpoint("gone"), keys: b.keys() }, userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/120" });
      service.answer = (p) => (p.endsWith("/gone") ? 410 : 201);
      const { results } = await call<{ results: any[] }>("push-test", { title: "Hello", body: "World" });
      expect(results.map((r) => [r.deviceId, r.status, r.ok, r.removed])).toEqual([["A", 201, true, false], ["B", 410, false, true]]);
      expect(results[0].line).toContain("iPhone/iPad");
      expect(results[0].line).toContain("ok (201)");
      expect(results[1].line).toContain("removed");
      expect(JSON.parse(b.decrypt(service.received[0]!.body))).toMatchObject({ t: "Hello", b: "World", tag: "herdr/test" });
      expect(service.received[0]!.headers.urgency).toBe("normal");
      expect((await call("status")).pushSubscriptions).toBe(1);
    } finally {
      await service.stop();
    }
  });

  it("the CLI command prints one line per subscription", async () => {
    const { pushTestCommand } = await import("../../src/push/index.ts");
    const service = await new FakePushService().start();
    try {
      const { api, call } = await startHost(tmpDir());
      await api("POST", "/api/push/subscribe", "tokA", { subscription: { endpoint: service.endpoint("one"), keys: new FakeBrowser().keys() }, userAgent: "UA" });
      let out = "";
      const ctx: any = { running: async () => true, call: (c: string, a: unknown) => call(c, a), io: { out: (t: string) => { out += t; }, err: (t: string) => { out += t; } } };
      expect(await pushTestCommand.run(ctx, [])).toBe(0);
      expect(out.trim().split("\n")).toHaveLength(1);
      expect(out).toContain("ok (201)");
    } finally {
      await service.stop();
    }
  });
});
