import { describe, expect, it } from "vitest";
import { MachineStore } from "../../src/core";
import { HostApi } from "../../src/host/api";
import { HostLink, PairingStore, formatCodeInput, hostConfigs, mergeHostMachines, sameOriginRelay } from "../../src/host/pairing";
import type { MachineConfig } from "../../src/transport";
import { MemoryStorage } from "../ui/setup";
import { FakeHost, TOKEN, hostMachine, paired } from "./fake-host";

const RELAY = "wss://studio.tail0.ts.net";

function link(host = new FakeHost()) {
  const storage = new MemoryStorage();
  const store = new MachineStore(storage);
  const pairing = new PairingStore(storage);
  const l = new HostLink(new HostApi(host.fetch), pairing, store, () => RELAY);
  return { host, store, pairing, link: l, storage };
}

const manual = (id: string, host: string, port = 22, o: Partial<MachineConfig> = {}): MachineConfig =>
  ({ id, name: id, host, port, user: "me", relayUrl: "wss://my-relay", relayToken: "mine", hostKeyFingerprint: `SHA256:${id}`, ...o });

describe("the pairing code as typed", () => {
  it("uppercases, adds the dash after four, and drops other characters", () => {
    expect(formatCodeInput("abcd")).toEqual({ display: "ABCD", code: null });
    expect(formatCodeInput("abcd2")).toEqual({ display: "ABCD-2", code: null });
    expect(formatCodeInput("ab cd-23 45")).toEqual({ display: "ABCD-2345", code: "ABCD2345" });
    expect(formatCodeInput("ABCD-2345-6789").display).toBe("ABCD-2345");
  });

  it("maps the look-alikes the way the host does: O is 0, I and L are 1", () => {
    expect(formatCodeInput("o0il-ILOx")).toEqual({ display: "0011-110X", code: "0011110X" });
  });

  it("is not a code with a letter outside the alphabet (U)", () => {
    expect(formatCodeInput("UUUU-UUUU").code).toBeNull();
  });
});

describe("host machines as stored configs", () => {
  it("get the id host:<name>, the same-origin relay, the device token and the fingerprints as a pinned set", () => {
    const [m] = hostConfigs([hostMachine("vps", "203.0.113.9", { port: 2200, fingerprints: ["SHA256:a", "SHA256:b"], note: "needs a direct route from this computer" })], { token: TOKEN, relayUrl: RELAY, computer: "studio" });
    expect(m).toEqual({
      id: "host:vps", name: "vps", host: "203.0.113.9", user: "me", port: 2200, relayUrl: RELAY, relayToken: TOKEN,
      hostKeyFingerprints: ["SHA256:a", "SHA256:b"], source: "host", hostComputer: "studio", note: "needs a direct route from this computer",
    });
  });

  it("the relay is this page's origin, wss on https and ws on http", () => {
    expect(sameOriginRelay({ protocol: "https:", host: "studio.tail0.ts.net" })).toBe("wss://studio.tail0.ts.net");
    expect(sameOriginRelay({ protocol: "http:", host: "127.0.0.1:8077" })).toBe("ws://127.0.0.1:8077");
  });
});

describe("merging a refreshed list (by host and port)", () => {
  const cfg = (ms: ReturnType<typeof hostMachine>[]) => hostConfigs(ms, { token: TOKEN, relayUrl: RELAY, computer: "studio" });

  it("a host entry wins over a hand-added duplicate; other hand-added machines stay untouched", () => {
    const dup = manual("my-vps", "VPS.example.net");
    const other = manual("lab", "lab.home.arpa", 2222);
    const out = mergeHostMachines([dup, other], cfg([hostMachine("vps", "vps.example.net")]));
    expect(out.map((m) => m.id)).toEqual(["lab", "host:vps"]);
    expect(out[0]).toBe(other);
  });

  it("same host on another port is not a duplicate", () => {
    const out = mergeHostMachines([manual("alt", "vps.example.net", 2222)], cfg([hostMachine("vps", "vps.example.net")]));
    expect(out.map((m) => m.id)).toEqual(["alt", "host:vps"]);
  });

  it("removes host machines the host no longer lists, never hand-added ones", () => {
    const first = cfg([hostMachine("studio", "127.0.0.1"), hostMachine("old", "old.example")]);
    const lab = manual("lab", "lab.home.arpa");
    const out = mergeHostMachines([...first, lab], cfg([hostMachine("studio", "127.0.0.1")]));
    expect(out.map((m) => m.id)).toEqual(["host:studio", "lab"]);
  });

  it("keeps order and identity of unchanged entries; adds new ones at the end", () => {
    const first = cfg([hostMachine("studio", "127.0.0.1"), hostMachine("vps", "vps.example")]);
    const out = mergeHostMachines(first, cfg([hostMachine("new", "new.example"), hostMachine("vps", "vps.example"), hostMachine("studio", "127.0.0.1")]));
    expect(out.map((m) => m.id)).toEqual(["host:studio", "host:vps", "host:new"]);
    expect(out[0]).toBe(first[0]);
    expect(out[1]).toBe(first[1]);
  });

  it("a host machine without fingerprints keeps the key trusted on the phone; one with a set does not need it", () => {
    const [a] = cfg([hostMachine("box", "box.example", { fingerprints: [] })]);
    const trusted = { ...a!, hostKeyFingerprint: "SHA256:trusted-here" };
    expect(mergeHostMachines([trusted], cfg([hostMachine("box", "box.example", { fingerprints: [] })]))[0]!.hostKeyFingerprint).toBe("SHA256:trusted-here");
    expect(mergeHostMachines([trusted], cfg([hostMachine("box", "box.example", { fingerprints: ["SHA256:known"] })]))[0]!.hostKeyFingerprint).toBeUndefined();
  });
});

describe("the link to the host", () => {
  it("stores the token and the machines at pairing; the hand-added duplicate goes", () => {
    const { link: l, store, pairing } = link();
    store.add(manual("lab", "lab.home.arpa"));
    store.add(manual("dup", "127.0.0.1"));
    const r = paired([hostMachine("studio", "127.0.0.1"), hostMachine("vps", "vps.example")]);
    if (r.state !== "paired") throw new Error();
    l.complete(r);
    expect(pairing.get()).toMatchObject({ token: TOKEN, computer: "studio", device: { name: "iphone" }, excluded: [{ name: "pi", reason: "reached through a command" }] });
    expect(store.list().map((m) => [m.id, m.relayUrl, m.relayToken, m.source ?? "hand"])).toEqual([
      ["lab", "wss://my-relay", "mine", "hand"],
      ["host:studio", RELAY, TOKEN, "host"],
      ["host:vps", RELAY, TOKEN, "host"],
    ]);
  });

  it("the pairing survives a restart (device storage)", () => {
    const { link: l, storage } = link();
    const r = paired([hostMachine("studio", "127.0.0.1")]);
    if (r.state !== "paired") throw new Error();
    l.complete(r);
    expect(new PairingStore(storage).get()?.token).toBe(TOKEN);
  });

  it("refresh asks /api/machines with the token and merges: new machine appears, manual one unchanged", async () => {
    const { link: l, host, store } = link();
    const r = paired([hostMachine("studio", "127.0.0.1")]);
    if (r.state !== "paired") throw new Error();
    l.complete(r);
    const lab = manual("lab", "lab.home.arpa");
    store.add(lab);
    host.machines = [hostMachine("studio", "127.0.0.1"), hostMachine("added-on-desktop", "new.example")];
    const res = await l.refresh();
    expect(res).toMatchObject({ ok: true, added: 1, removed: 0 });
    expect(host.calls("/api/machines")[0]!.auth).toBe(`Bearer ${TOKEN}`);
    expect(store.list().map((m) => m.id)).toEqual(["host:studio", "lab", "host:added-on-desktop"]);
    expect(store.get("lab")).toEqual(lab);
  });

  it("refresh failures read well: revoked (401), core down (503), unreachable", async () => {
    const { link: l, host, pairing } = link();
    pairing.set({ token: "revoked", device: { name: "iphone", fingerprint: "x" }, computer: "studio", pairedAt: "", excluded: [] });
    expect(await l.refresh()).toMatchObject({ ok: false, revoked: true });
    pairing.patch({ token: TOKEN });
    host.machinesStatus = 503;
    expect(await l.refresh()).toMatchObject({ ok: false, message: expect.stringContaining("herdr-core isn't answering on studio") });
    host.down = true;
    expect(await l.refresh()).toMatchObject({ ok: false, message: "Couldn't reach studio." });
  });

  it("a phone paired before: host entries for other machines go once the computer lists only itself", async () => {
    const { link: l, host, store } = link();
    const r = paired([hostMachine("studio", "127.0.0.1"), hostMachine("mb-air", "mb-air.ts.net")]);
    if (r.state !== "paired") throw new Error();
    l.complete(r);
    store.add(manual("lab", "lab.home.arpa"));
    store.rememberFolder("host:mb-air", "/old");
    host.machines = [hostMachine("studio", "127.0.0.1")];
    expect(await l.refreshOnStart()).toMatchObject({ ok: true, added: 0, removed: 1 });
    expect(store.list().map((m) => m.id)).toEqual(["host:studio", "lab"]);
    expect(store.recentFolders("host:mb-air")).toEqual([]);
  });

  it("the start refresh changes nothing when the computer can't say (no machines, unreachable) or the phone isn't paired", async () => {
    const { link: l, host, store } = link();
    expect(await l.refreshOnStart()).toBeNull();
    const r = paired([hostMachine("studio", "127.0.0.1"), hostMachine("mb-air", "mb-air.ts.net")]);
    if (r.state !== "paired") throw new Error();
    l.complete(r);
    host.machines = [];
    expect(await l.refreshOnStart()).toMatchObject({ ok: false });
    host.down = true;
    expect(await l.refreshOnStart()).toMatchObject({ ok: false });
    expect(store.list().map((m) => m.id)).toEqual(["host:studio", "host:mb-air"]);
  });

  it("unpair forgets the token and the host's machines; hand-added machines stay", () => {
    const { link: l, store, pairing } = link();
    const r = paired([hostMachine("studio", "127.0.0.1")]);
    if (r.state !== "paired") throw new Error();
    l.complete(r);
    store.add(manual("lab", "lab.home.arpa"));
    l.unpair();
    expect(pairing.get()).toBeNull();
    expect(store.list().map((m) => m.id)).toEqual(["lab"]);
  });
});

describe("the host API", () => {
  it("health is true only for {ok:true}", async () => {
    const host = new FakeHost();
    const api = new HostApi(host.fetch);
    expect(await api.health()).toBe(true);
    host.health = { ok: "yes" };
    expect(await api.health()).toBe(false);
    host.health = null;
    expect(await api.health()).toBe(false);
    host.down = true;
    expect(await api.health()).toBe(false);
  });

  it("a refusal carries the status and the X-Pair-Reason", async () => {
    const host = new FakeHost();
    host.pairAnswer = { status: 429, reason: "locked", error: "too many wrong codes" };
    const e = await new HostApi(host.fetch).pair({ code: "ABCD2345", publicKeyLine: "ssh-ed25519 AAAA x", deviceName: "iphone" }).catch((x) => x);
    expect(e).toMatchObject({ status: 429, reason: "locked", message: "too many wrong codes" });
  });
});
