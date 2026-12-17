import { describe, expect, it } from "vitest";
import { base64UrlToBytes } from "../../src/host/push";
import { RelayError } from "../../src/ssh/ssh";
import type { OpenFn } from "../../src/ui/services";
import { FakePeer, FakeTransport, goodHello } from "../core/helpers";
import { agentRecord, config, makeServices, until } from "../ui/setup";
import { TOKEN } from "./fake-host";
import { FakeNotification, pushEnv, type PushEnvOptions } from "./fake-push";

function services(o: PushEnvOptions = {}, machines: Parameters<typeof makeServices>[0] = {}, configs = Object.keys(machines).map((id) => config(id))) {
  const env = pushEnv(o);
  const s = makeServices(machines, { configs, extra: env.extra });
  return { ...env, ...s, push: s.services.push };
}

describe("notification switch states", () => {
  it("in an iOS Safari tab: Add to Home Screen, paired or not", async () => {
    expect(await services({ standalone: false, ios: true }).push.state()).toEqual({ kind: "ios-tab" });
    expect(await services({ standalone: false, ios: true, paired: false }).push.state()).toEqual({ kind: "ios-tab" });
  });

  it("over plain HTTP: unavailable; without push support: unsupported; not paired: not-paired", async () => {
    expect(await services({ secure: false }).push.state()).toEqual({ kind: "insecure" });
    expect(await services({ pushSupported: false }).push.state()).toEqual({ kind: "unsupported" });
    expect(await services({ paired: false }).push.state()).toEqual({ kind: "not-paired" });
    expect(await services({ noWorker: true }).push.state()).toEqual({ kind: "unsupported" });
  });

  it("permission denied: blocked", async () => {
    expect(await services({ permission: "denied" }).push.state()).toEqual({ kind: "denied" });
  });

  it("in the installed app (standalone): off until subscribed, then on", async () => {
    const e = services({ standalone: true, ios: true, permission: "granted" });
    expect(await e.push.state()).toEqual({ kind: "off" });
    e.setSub("https://web.push.apple.com/xyz");
    expect(await e.push.state()).toEqual({ kind: "on", endpoint: "https://web.push.apple.com/xyz" });
  });
});

describe("turning notifications on and off", () => {
  it("on: the permission prompt first, then subscribe with the host's key, then register it with the device token", async () => {
    const e = services();
    const s = await e.push.enable();
    expect(s).toEqual({ kind: "on", endpoint: "https://web.push.apple.com/abc" });
    expect(e.requestPermission).toHaveBeenCalledTimes(1);
    expect(e.requestPermission.mock.invocationCallOrder[0]).toBeLessThan(e.host.fetch.mock.invocationCallOrder[0]!);
    expect(e.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(e.host.publicKey) });
    const [sub] = e.host.calls("/api/push/subscribe", "POST");
    expect(sub).toEqual({
      method: "POST", path: "/api/push/subscribe", auth: `Bearer ${TOKEN}`,
      body: { subscription: { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "p256-key", auth: "auth-secret" } }, userAgent: "Mozilla/5.0 (iPhone)" },
    });
  });

  it("the prompt answered no: denied, nothing subscribed", async () => {
    const e = services({ answer: "denied" });
    expect(await e.push.enable()).toEqual({ kind: "denied" });
    expect(e.subscribe).not.toHaveBeenCalled();
    expect(e.host.calls("/api/push/subscribe")).toEqual([]);
  });

  it("a subscription made with older push keys is replaced", async () => {
    const e = services({ permission: "granted" });
    const old = e.setSub("https://old", new Uint8Array([1, 2, 3]));
    await e.push.enable();
    expect(old.unsubscribe).toHaveBeenCalled();
    expect(e.subscribe).toHaveBeenCalled();
  });

  it("off: the host forgets the endpoint, then the browser unsubscribes", async () => {
    const e = services({ permission: "granted" });
    const s = e.setSub("https://web.push.apple.com/xyz");
    expect(await e.push.disable()).toEqual({ kind: "off" });
    expect(e.host.calls("/api/push/unsubscribe", "POST")[0]).toMatchObject({ auth: `Bearer ${TOKEN}`, body: { endpoint: "https://web.push.apple.com/xyz" } });
    expect(s.unsubscribe).toHaveBeenCalled();
  });

  it("blocked states never prompt", async () => {
    for (const o of [{ standalone: false, ios: true }, { secure: false }, { permission: "denied" as const }, { paired: false }]) {
      const e = services(o);
      await e.push.enable();
      expect(e.requestPermission).not.toHaveBeenCalled();
    }
  });
});

describe("prefs", () => {
  it("are read from and saved to the host (PUT), and kept on the pairing record", async () => {
    const e = services();
    expect(await e.push.prefs()).toEqual({ needsYou: true, finished: false, hideText: false, commandDone: true, ezJobs: true });
    expect(await e.push.setPrefs({ finished: true })).toEqual({ needsYou: true, finished: true, hideText: false, commandDone: true, ezJobs: true });
    expect(e.host.calls("/api/push/prefs", "PUT")[0]).toMatchObject({ auth: `Bearer ${TOKEN}`, body: { finished: true } });
    expect(e.pairing.get()?.prefs?.finished).toBe(true);
  });
});

describe("on open: stale notifications closed, badge reset", () => {
  const studio = {
    terminals: [
      agentRecord("t1", "blocked", { turn: 1 }),
      agentRecord("t2", "idle", { turn: 2, seen: 1 }), // done, unseen
      agentRecord("nas/t3", "blocked", { turn: 1 }), // forwarded from nas (not added)
      agentRecord("mb-air/t1", "blocked", { turn: 1 }), // forwarded copy of a machine connected directly
    ],
  };
  const mbAir = { terminals: [agentRecord("t1", "working", { turn: 1 })] };
  const configs = [config("host:studio", { name: "studio", source: "host" }), config("host:mb-air", { name: "mb-air", source: "host" })];

  async function opened(o: { finished?: boolean } = {}) {
    const e = services({ permission: "granted" }, { "host:studio": studio, "host:mb-air": mbAir }, configs);
    if (o.finished) e.pairing.patch({ prefs: { needsYou: true, finished: true, hideText: false, commandDone: true, ezJobs: true } });
    await until(() => e.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
    for (const tag of ["studio/t1", "studio/t9", "mb-air/t1", "nas/t3", "nas/t4", "studio/t2"]) e.notifications.push(new FakeNotification(tag));
    return e;
  }
  const open = (e: Awaited<ReturnType<typeof opened>>) => e.notifications.filter((n) => !n.closed).map((n) => n.tag);

  it("closes those whose agent no longer waits and sets the badge to what waits", async () => {
    const e = await opened();
    const r = await e.push.sync(e.services.machines);
    // mb-air/t1 now works (the forwarded blocked copy is a stale duplicate); studio/t9 and nas/t4 are gone; studio/t2 is only done.
    expect(open(e)).toEqual(["studio/t1", "nas/t3"]);
    expect(r).toEqual({ closed: 4, badge: 2 });
    expect(e.setBadge).toHaveBeenLastCalledWith(2);
  });

  it("with Finished on, done-and-unseen agents count too and keep their notification", async () => {
    const e = await opened({ finished: true });
    const r = await e.push.sync(e.services.machines);
    expect(open(e)).toEqual(["studio/t1", "nas/t3", "studio/t2"]);
    expect(r.badge).toBe(3);
  });

  it("keeps notifications of machines it can't see, and asks the host for the badge when not all are connected", async () => {
    const env = pushEnv({ permission: "granted" });
    const open: OpenFn = async (m) => {
      if (m.id === "down") throw new RelayError("timed out connecting");
      const transport = new FakeTransport();
      const peer = new FakePeer(transport, goodHello());
      peer.on("events.subscribe", () => ({ channel: 1, seq: 0, terminals: mbAir.terminals }));
      return { transport, hostKeyFingerprint: "SHA256:x" };
    };
    const e = { ...env, ...makeServices({}, { open, configs: [config("host:mb-air", { name: "mb-air", source: "host" }), config("down")], extra: env.extra }) };
    e.host.badge = 5;
    await until(() => e.services.machines.get("host:mb-air")!.state.status.kind === "connected" && e.services.machines.get("down")!.state.status.kind === "unreachable", "settled");
    e.notifications.push(new FakeNotification("far/t1"), new FakeNotification("mb-air/t1"));
    const r = await e.services.push.sync(e.services.machines);
    expect(e.notifications.filter((n) => !n.closed).map((n) => n.tag)).toEqual(["far/t1"]);
    expect(r.badge).toBe(5);
    expect(e.host.calls("/api/push/badge")[0]!.auth).toBe(`Bearer ${TOKEN}`);
    e.services.machines.dispose();
  });
});
