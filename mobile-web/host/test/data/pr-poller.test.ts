import { describe, expect, it } from "vitest";
import { coreDoc, makePrPollerFeature, PrPoller, type PrPollerFact } from "../../src/data/pr-poller.ts";
import { DataHub } from "../../src/data/hub.ts";
import type { CommandRunner } from "../../src/runner.ts";
import { dataHost, ScriptError } from "./helpers.ts";

const T0 = Date.UTC(2026, 0, 10, 12, 0, 0);
const DOC = "herdr.pull-requests";
const INTERVAL = 120_000; // the desktop poller's default; ttl = 3 intervals

/** An in-memory doc store with the core's compare-and-set semantics. */
function memoryCore(initial: unknown = null) {
  let value = initial;
  let version = initial === null ? 0 : 1;
  const calls: { method: string; params: any }[] = [];
  const call = async (method: string, params: any = {}): Promise<any> => {
    calls.push({ method, params });
    if (method === "doc.get") return { value, version };
    if (method === "doc.set") {
      if (params.version !== version) throw Object.assign(new Error("conflict"), { kind: "conflict" });
      value = params.value; version++;
      return { version };
    }
    throw new Error(method);
  };
  return { call, calls, get value(): any { return value; }, set value(v: any) { value = v; version++; }, get version() { return version; } };
}

const node = (number: number) => ({
  number, title: `PR ${number}`, url: `https://github.com/o/r/pull/${number}`, isDraft: false,
  createdAt: "2026-01-01", updatedAt: "2026-01-05T00:00:00Z", mergeable: "MERGEABLE", headRefName: `b${number}`,
  headRefOid: "abc", reviewDecision: null, author: { login: "me" }, mergeQueueEntry: null,
  commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS", contexts: { checkRunCountsByState: [{ state: "SUCCESS", count: 2 }] } } } }] },
});
const rateLimit = { cost: 1, remaining: 4000, resetAt: "2026-01-10T13:00:00Z" };
const detailNode = { reviewRequests: { totalCount: 0 }, latestOpinionatedReviews: { nodes: [] }, reviewThreads: { nodes: [] },
  commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [] } } } }] } };

/** A fake gh over the mods' exec shape; records every call. */
function fakeGh() {
  const calls: { cmd: string; args: string[]; o: any }[] = [];
  const modExec = async (cmd: string, args: string[], o: any = {}) => {
    calls.push({ cmd, args, o });
    if (cmd !== "gh") return { code: 127, stdout: "", stderr: "nope" };
    const q = args[0] === "api" && args[1] === "graphql" ? args[3] ?? "" : "";
    if (q.includes("fragment Detail")) return { code: 0, stdout: JSON.stringify({ data: { rateLimit, d0: { p1: detailNode } } }), stderr: "" };
    return { code: 0, stdout: JSON.stringify({ data: { viewer: { login: "me" }, rateLimit, r0: { nodes: [node(1)] }, r1: { nodes: [] }, r2: { nodes: [] }, r3: { nodes: [] } } }), stderr: "" };
  };
  return { modExec, calls };
}

const ghOk = { ok: true, state: "available" };
function build(core: ReturnType<typeof memoryCore>, opts: { gh?: any; now: () => number; machine?: string }) {
  const gh = fakeGh();
  const hub = new DataHub();
  const poller = new PrPoller({
    core, hub, machineName: opts.machine ?? "mac", now: opts.now,
    exec: { modExec: gh.modExec } as never,
    tools: { local: async () => ({ gh: opts.gh ?? ghOk }) } as never,
  });
  return { poller, gh, hub };
}
const docWith = (extra: Record<string, unknown> = {}) => ({ v: 1, repos: { "o/r": { open: [], merged: [], error: null } }, ...extra });

describe("coreDoc", () => {
  it("update retries on a conflict and leaves the doc when fn returns undefined", async () => {
    const core = memoryCore({ v: 1, n: 0 });
    const d = coreDoc(core);
    let raced = false;
    const out = await d.update(DOC, (v) => { if (!raced) { raced = true; core.value = { v: 1, n: 5 }; } return { ...v, n: v.n + 1 }; });
    expect(out).toEqual({ v: 1, n: 6 }); // retried over the racing write
    expect(core.value).toEqual({ v: 1, n: 6 });
    const writes = core.calls.length;
    expect(await d.update(DOC, () => undefined)).toEqual({ v: 1, n: 6 });
    expect(core.calls.length).toBe(writes + 1);
  });
});

describe("pr fallback poller", () => {
  it("does not poll and says so when the doc does not exist", async () => {
    const core = memoryCore();
    const { poller, gh } = build(core, { now: () => T0 });
    await poller.step();
    expect(poller.text).toBe("no repos yet");
    expect(gh.calls).toEqual([]);
    expect(core.calls.some((c) => c.method === "doc.set")).toBe(false);
  });

  it("defers while a desktop window's lease is live, and for one more ttl after it expires", async () => {
    const lease = { owner: "win-1", expires: T0 - 1000 };
    const core = memoryCore(docWith({ lease }));
    let now = T0;
    const { poller, gh } = build(core, { now: () => now });
    const wait = await poller.step();
    expect(poller.current).toMatchObject({ state: "deferring", holder: "win-1" });
    expect(gh.calls).toEqual([]);
    expect(core.value.lease).toEqual(lease);
    expect(wait).toBeGreaterThan(0);
    // expired, but not yet by one more ttl (3 * 120 s)
    now = T0 + 3 * INTERVAL - 2000;
    await poller.step();
    expect(gh.calls).toEqual([]);
    expect(core.value.lease).toEqual(lease);
    // expired for one more ttl: the host takes the lease and polls
    now = T0 + 3 * INTERVAL + 1500;
    await poller.step();
    expect(core.value.lease.owner).toBe("host-mac");
    expect(core.value.polled_at).toBe(now);
    expect(gh.calls.length).toBeGreaterThan(0);
    expect(poller.current).toMatchObject({ state: "polling", holder: "host-mac" });
  });

  it("takes a free lease, polls only the doc's repos with default props, and keeps polling as holder", async () => {
    const core = memoryCore(docWith({ extra_field: { keep: true } }));
    let now = T0;
    const { poller, gh, hub } = build(core, { now: () => now });
    const wait = await poller.step();
    expect(wait).toBe(INTERVAL);
    expect(core.value.lease).toEqual({ owner: "host-mac", expires: T0 + 3 * INTERVAL });
    expect(core.value.polled_at).toBe(T0);
    expect(Object.keys(core.value.repos)).toEqual(["o/r"]); // never discovers new repos
    expect(core.value.repos["o/r"].open.map((p: any) => p.number)).toEqual([1]);
    expect(core.value.extra_field).toEqual({ keep: true });
    expect(gh.calls.some((c) => c.cmd === "git")).toBe(false); // spaces are []
    expect(hub.get("pr-poller")).toMatchObject({ state: "polling", holder: "host-mac" });
    now += INTERVAL;
    await poller.step(); // the holder keeps polling and renewing
    expect(core.value.polled_at).toBe(now);
    expect(core.value.lease.owner).toBe("host-mac");
  });

  it("reads a settings field from the doc when present", async () => {
    const core = memoryCore(docWith({ settings: { poll_seconds: 600 } }));
    const { poller } = build(core, { now: () => T0 });
    expect(await poller.step()).toBe(600_000);
  });

  it("never takes the lease without gh, and says why", async () => {
    const core = memoryCore(docWith());
    const { poller, gh } = build(core, { now: () => T0, gh: { ok: false, state: "broken", reason: "gh is not logged in: run `gh auth login`." } });
    await poller.step();
    expect(poller.text).toBe("gh is not logged in");
    expect(poller.current.state).toBe("no-gh");
    expect(core.calls).toEqual([]);
    expect(gh.calls).toEqual([]);
    const missing = build(core, { now: () => T0, gh: { ok: false, state: "missing", reason: "gh is not installed or not on the host's PATH." } });
    await missing.poller.step();
    expect(missing.poller.text).toMatch(/not installed/);
  });

  it("answers an unreachable core as an error state, not a crash", async () => {
    const core = memoryCore(docWith());
    const { poller } = build({ ...core, call: async () => { throw new Error("herdr-core is not connected"); } } as never, { now: () => T0 });
    await poller.step();
    expect(poller.current).toMatchObject({ state: "error", text: "herdr-core is not connected" });
  });
});

describe("pr poller in the data module", () => {
  const ghRunner: CommandRunner = async (cmd, args) => {
    if (cmd !== "gh") return { code: null, stdout: "", stderr: "", error: "ENOENT" };
    if (args[0] === "--version") return { code: 0, stdout: "gh version 2.45.0\n", stderr: "" };
    if (args[0] === "auth") return { code: 0, stdout: "ok", stderr: "" };
    return { code: 0, stdout: JSON.stringify({ data: { viewer: { login: "me" }, rateLimit, r0: { nodes: [node(1)] }, r1: { nodes: [] }, r2: { nodes: [] }, r3: { nodes: [] } } }), stderr: "" };
  };

  /** A doc stored by scripts, like the core's. */
  function docScripts(initial: unknown) {
    const store = { value: initial as any, version: 1 };
    return {
      store,
      scripts: {
        "doc.get": ({ name }: { name: string }) => (name === DOC ? { value: store.value, version: store.version } : { value: null, version: 0 }),
        "doc.set": ({ name, value, version }: any) => {
          if (name !== DOC) return { version: 1 };
          if (version !== store.version) throw new ScriptError({ message: "conflict", data: { kind: "conflict" } });
          store.value = value; store.version++;
          return { version: store.version };
        },
      },
    };
  }

  it("status shows prPoller and the snapshot carries it; the phone's doc stays fresh without a desktop", async () => {
    const d = docScripts({ v: 1, repos: { "o/r": { open: [], merged: [], error: null } } });
    let poller!: PrPoller;
    const h = await dataHost({ runner: ghRunner, scripts: d.scripts as never, features: [makePrPollerFeature({ auto: false, onReady: (p) => { poller = p; } })] });
    expect((await h.host.statusObject()).prPoller).toBe("idle");
    await poller.step();
    expect((await h.host.statusObject()).prPoller).toBe("polling");
    expect(d.store.value.lease.owner).toBe("host-testbox");
    const snap = await h.get("/api/data/snapshot");
    expect(snap.json.prPoller as PrPollerFact).toMatchObject({ state: "polling", holder: "host-testbox" });
  });

  it("does not poll while a desktop window holds the lease", async () => {
    const lease = { owner: "window-9", expires: Date.now() + 5 * 60_000 };
    const d = docScripts({ v: 1, repos: { "o/r": { open: [], merged: [], error: null } }, lease });
    let poller!: PrPoller;
    const h = await dataHost({ runner: ghRunner, scripts: d.scripts as never, features: [makePrPollerFeature({ auto: false, onReady: (p) => { poller = p; } })] });
    await poller.step();
    expect(d.store.value.lease).toEqual(lease);
    expect(d.store.version).toBe(1);
    expect((await h.host.statusObject()).prPoller).toBe("window-9 polls");
  });
});
