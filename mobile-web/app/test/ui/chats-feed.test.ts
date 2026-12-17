import { describe, expect, it, vi } from "vitest";
import { ChatsFeed } from "../../src/ui/chats-feed";
import type { Slot } from "../../src/model/chats";

const slot = (name: string, o: Partial<Slot> = {}): Slot => ({ name, sessionId: "s1", on: null, online: true, terminals: [], ...o });

function feed(o: { machine?: string; tools?: Record<string, unknown>; answer?: (q: any) => any; state?: string } = {}) {
  const calls: any[] = [];
  const api = { chatsRecent: vi.fn(async (_t: string, q: any) => { calls.push(q); return (o.answer ?? (() => ({ ok: true, data: { machine: "x", days: q.days, sessions: [{ id: "a" }], lineage: "", repos: {}, total: 1, at: 1 } })))(q); }) };
  let t = 1000;
  const f = new ChatsFeed({
    machines: { get: () => undefined, list: () => [] } as any,
    host: { api, pairing: { get: () => ({ token: "tok", computer: "studio" }) } } as any,
    hostData: () => ({ state: { value: o.state ?? "live" }, machine: { value: o.machine ?? "studio" }, machineTools: { value: o.tools ?? { studio: {}, vps: {} } } }) as any,
    storage: null, now: () => t,
  });
  return { f, calls, api, tick: (ms: number) => { t += ms; } };
}

describe("ChatsFeed recent chats", () => {
  it("asks the paired computer with no machine, a reached machine by name, and a machine the host does not know not at all", async () => {
    const { f, calls } = feed();
    await f.readRecent(slot("studio"), 14);
    await f.readRecent(slot("vps", { on: "vps" }), 14);
    await f.readRecent(slot("stranger"), 14);
    expect(calls).toEqual([{ days: 14 }, { machine: "vps", days: 14 }]);
    expect(f.machines.get("studio")!.recent!.sessions).toHaveLength(1);
    expect(f.machines.has("stranger")).toBe(false);
  });

  it("reads at most once a minute per machine, again when forced or when the window widens", async () => {
    const { f, calls, tick } = feed();
    const s = slot("studio");
    await f.readRecent(s, 14);
    await f.readRecent(s, 14);
    expect(calls).toHaveLength(1);
    tick(61_000);
    await f.readRecent(s, 14);
    await f.readRecent(s, 30);
    await f.readRecent(s, 30, true);
    expect(calls.map((c) => c.days)).toEqual([14, 14, 30, 30]);
  });

  it("keeps the last list and notes why when the host refuses (503 fr), and skips an offline machine", async () => {
    let fail = false;
    const { f, calls } = feed({ answer: () => (fail ? { ok: false, unavailable: true, status: 503, error: "fr is not installed on vps", what: "fr" } : { ok: true, data: { days: 14, sessions: [{ id: "a" }], lineage: "", repos: {} } }) });
    await f.readRecent(slot("studio"), 14);
    fail = true;
    await f.readRecent(slot("studio"), 14, true);
    expect(f.machines.get("studio")!.recent!.sessions).toHaveLength(1);
    expect(f.machines.get("studio")!.note).toBe("fr is not installed on vps");
    await f.readRecent(slot("studio", { online: false }), 14, true);
    expect(calls).toHaveLength(2);
  });

  it("does nothing while the host is not live", async () => {
    const { f, calls } = feed({ state: "down" });
    await f.readRecent(slot("studio"), 14);
    expect(calls).toEqual([]);
  });
});
