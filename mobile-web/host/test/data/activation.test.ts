import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Activation } from "../../src/data/activation.ts";
import { dataHost } from "./helpers.ts";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("tracker activation", () => {
  it("starts on the first stream, stops 60 s after the last closes", () => {
    const a = new Activation();
    const log: string[] = [];
    a.onActivate(() => { log.push("start"); });
    a.onDeactivate(() => { log.push("stop"); });
    expect(a.active).toBe(false);
    a.streamOpened();
    a.streamOpened();
    expect(log).toEqual(["start"]);
    a.streamClosed();
    vi.advanceTimersByTime(120_000);
    expect(log).toEqual(["start"]); // one stream is still open
    a.streamClosed();
    vi.advanceTimersByTime(59_999);
    expect(log).toEqual(["start"]);
    vi.advanceTimersByTime(2);
    expect(log).toEqual(["start", "stop"]);
    expect(a.active).toBe(false);
  });

  it("a stream opened during the linger keeps the trackers running", () => {
    const a = new Activation();
    const log: string[] = [];
    a.onActivate(() => { log.push("start"); });
    a.onDeactivate(() => { log.push("stop"); });
    a.streamOpened();
    a.streamClosed();
    vi.advanceTimersByTime(30_000);
    a.streamOpened();
    vi.advanceTimersByTime(120_000);
    expect(log).toEqual(["start"]);
    a.streamClosed();
    vi.advanceTimersByTime(60_001);
    expect(log).toEqual(["start", "stop"]);
    a.streamOpened();
    expect(log).toEqual(["start", "stop", "start"]);
  });

  it("a feature registered while active starts at once; dispose stops now; a failing hook is logged", () => {
    const logs: string[] = [];
    const a = new Activation({ log: (l) => logs.push(l) });
    a.streamOpened();
    const seen: string[] = [];
    a.onActivate(() => { seen.push("late"); });
    a.onActivate(() => { throw new Error("boom"); });
    a.onDeactivate(() => { seen.push("stop"); });
    expect(seen).toEqual(["late"]);
    expect(logs.join()).toMatch(/boom/);
    a.dispose();
    expect(seen).toEqual(["late", "stop"]);
  });

  it("through the module: opening an event stream activates the features' trackers", async () => {
    vi.useRealTimers();
    const log: string[] = [];
    const h = await dataHost({ lingerMs: 150, features: [(ctx) => { ctx.onActivate(() => { log.push("start"); }); ctx.onDeactivate(() => { log.push("stop"); }); }] });
    expect(log).toEqual([]);
    const s = await h.stream("/api/data/events");
    await s.next();
    expect(log).toEqual(["start"]);
    s.close();
    await s.closed;
    await new Promise((r) => setTimeout(r, 60));
    expect(log).toEqual(["start"]);
    await new Promise((r) => setTimeout(r, 200));
    expect(log).toEqual(["start", "stop"]);
  });
});
