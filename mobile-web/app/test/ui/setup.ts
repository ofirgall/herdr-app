/** Services over scripted cores (FakePeer), for the screen tests. */
import { afterEach, expect, vi } from "vitest";
import type { MachineConfig } from "../../src/transport";
import { MachineStore, type KeyValueStorage, type VisibilitySource } from "../../src/core";
import type { DeviceKey } from "../../src/ssh/keys";
import type { OpenOptions } from "../../src/ssh/ssh";
import { createServices, type CreateOptions, type OpenFn } from "../../src/ui/services";
import { FakePeer, FakeTransport, goodHello } from "../core/helpers";
import { guardNoDocSet, takeDocWrites } from "../helpers/no-doc-set";

// Every fake core made here refuses doc.set, and a test that tried fails even if the app caught the error.
afterEach(() => { expect(takeDocWrites().map((e) => e.message)).toEqual([]); });

export class MemoryStorage implements KeyValueStorage {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

export class FakeVisibility implements VisibilitySource {
  private cbs = new Set<(v: boolean) => void>();
  state = true;
  visible() { return this.state; }
  subscribe(cb: (v: boolean) => void) { this.cbs.add(cb); return () => this.cbs.delete(cb); }
  set(v: boolean) { this.state = v; for (const cb of [...this.cbs]) cb(v); }
}

export const agentRecord = (address: string, state: string, o: { turn?: number; seen?: number; title?: string; app?: string; cwd?: string } = {}) => ({
  address, state: "live", title: o.title ?? "", status: { state, app: o.app ?? "claude" }, turn: o.turn ?? 0, cwd: o.cwd ?? "/home/me/code/api",
  labels: o.seen === undefined ? {} : { "herdr.seen": String(o.seen) },
});

export const layoutDoc = {
  spaces: [
    { id: "s-api", name: "api", folder: "/home/me/code/api", tabs: [{ id: "c1", name: "work", root: { id: "p1", type: "block", content: { terminal: "t1" } } }] },
    { id: "s-web", name: "web", folder: "/home/me/code/web", tabs: [] },
  ],
};

export const fakeKey = { publicKeyLine: "ssh-ed25519 AAAAC3Nz-test herdr-browser", fingerprint: "SHA256:phone" } as DeviceKey;

export interface MachineScript {
  terminals?: unknown[];
  doc?: unknown;
  /** Extra handlers on the peer. */
  setup?: (peer: FakePeer) => void;
}

export function config(id: string, o: Partial<MachineConfig> = {}): MachineConfig {
  return { id, name: id, host: `${id}.example`, user: "me", port: 22, relayUrl: "wss://relay", relayToken: "tok", hostKeyFingerprint: `SHA256:${id}`, ...o };
}

/** Services whose machines answer from FakePeers. `open` may be replaced per test. */
export function makeServices(machines: Record<string, MachineScript>, o: { storage?: MemoryStorage; open?: OpenFn; configs?: MachineConfig[]; extra?: Partial<CreateOptions> } = {}) {
  const storage = o.storage ?? new MemoryStorage();
  const store = new MachineStore(storage);
  if (!o.storage) for (const c of o.configs ?? Object.keys(machines).map((id) => config(id))) store.add(c);
  const peers = new Map<string, FakePeer>();
  const open: OpenFn = o.open ?? (async (m: MachineConfig, _k: DeviceKey, _opts: OpenOptions) => {
    const script = machines[m.id] ?? {};
    const transport = new FakeTransport();
    const peer = guardNoDocSet(new FakePeer(transport, goodHello({ version: "0.1.12" })));
    peer.on("events.subscribe", () => ({ channel: 1, seq: 0, terminals: script.terminals ?? [] }));
    peer.on("doc.get", () => ({ value: script.doc ?? null, version: 1 }));
    peer.on("server.status", () => ({}));
    peer.on("terminal.label", () => ({}));
    script.setup?.(peer);
    peers.set(m.id, peer);
    return { transport, hostKeyFingerprint: m.hostKeyFingerprint ?? "SHA256:new" };
  });
  const clipboard = { writeText: vi.fn(async (_t: string) => {}), readText: vi.fn(async () => "pasted") };
  const visibility = new FakeVisibility();
  const services = createServices({ store, open, deviceKey: async () => fakeKey, clipboard, visibility, hostData: false, chatsStorage: null, ...o.extra });
  return { services, store, storage, peers, clipboard, visibility };
}

/** Lets promises and 0 ms timers run (real timers). */
export const tick = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

export async function until(cond: () => boolean, what = "condition", ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await tick(5);
  }
}
