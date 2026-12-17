import { describe, expect, it, vi } from "vitest";
import { HttpError } from "../../../src/router.ts";
import { DEDUPE_MS, actionsOf, parseBody, place, tileCommand } from "../../../src/data/actions/common.ts";
import type { DataFeature } from "../../../src/data/features.ts";
import { actionHost } from "./fixture.ts";

describe("parseBody", () => {
  it("rejects an unknown field, a non-object, a missing or non-string field", () => {
    const spec = { required: ["requestId"], optional: ["message"] };
    expect(() => parseBody({ requestId: "r", argv: ["x"] }, spec)).toThrowError(new HttpError(400, 'Unknown field "argv".'));
    expect(() => parseBody(null, spec)).toThrow(/JSON object/);
    expect(() => parseBody([], spec)).toThrow(/JSON object/);
    expect(() => parseBody({}, spec)).toThrow(/"requestId" is required/);
    expect(() => parseBody({ requestId: 3 }, spec)).toThrow(/must be a string/);
    expect(parseBody({ requestId: "r", message: "" }, spec)).toEqual({ requestId: "r" });
    expect(parseBody({ requestId: "r", message: null }, spec)).toEqual({ requestId: "r" });
  });
});

describe("place (adoption labels)", () => {
  it("a new space: fresh ids (never adopt:), a different tab id, herdr.fresh=phone, herdr.seen=0, no names or parent", () => {
    const p = place();
    expect(p.space).toMatch(/^m[0-9a-z]+$/);
    expect(p.space.startsWith("adopt:")).toBe(false);
    expect(p.labels).toEqual({ "herdr.space": p.space, "herdr.tab": expect.stringMatching(/^m/), "herdr.fresh": "phone", "herdr.seen": "0" });
    expect(p.labels["herdr.tab"]).not.toBe(p.space);
    expect(p.labels).not.toHaveProperty("herdr.placed");
    expect(place().labels["herdr.tab"]).not.toBe(p.labels["herdr.tab"]);
  });
  it("an existing space keeps its id, gets a fresh tab and no herdr.fresh", () => {
    const p = place({ space: "s3" });
    expect(p.space).toBe("s3");
    expect(p.labels["herdr.space"]).toBe("s3");
    expect(p.labels["herdr.tab"]).not.toBe("s3");
    expect(p.labels).not.toHaveProperty("herdr.fresh");
  });
  it("names and parent only when given", () => {
    const p = place({ spaceName: "Inbox", tabName: "fix", parent: "s1" });
    expect(p.labels).toMatchObject({ "herdr.space.name": "Inbox", "herdr.tab.name": "fix", "herdr.space.parent": "s1", "herdr.fresh": "phone" });
    expect(Object.keys(place().labels).some((k) => /name|parent/.test(k))).toBe(false);
  });
});

describe("tileCommand", () => {
  const claude = { key: "claude", argv: ["claude"], takesTask: true, taskArgv: ["claude"] };
  it("appends the task as one argument and runs in the login shell", () => {
    const argv = tileCommand(claude, "fix the login test");
    expect(argv.slice(4)).toEqual(["claude", "fix the login test"]);
    expect(argv[0]).toBe("sh");
  });
  it("refuses a task for a tile that takes none, in the desktop's words", () => {
    expect(() => tileCommand({ key: "terminal", argv: null, takesTask: false, taskArgv: null }, "x")).toThrow("This choice can't take a first message. Pick an agent, or clear the message.");
  });
});

describe("the shared plumbing, through a probe route", () => {
  // A stand-in for the new-space action: place + spaceShowing + runTerminal.
  const probe: DataFeature = (ctx) => {
    const a = actionsOf(ctx);
    ctx.addRoute("POST", "/api/actions/probe", async (req) => {
      const b = parseBody(req.body, { required: ["requestId", "folder"], optional: ["machine"] });
      return a.once(req, b.requestId!, async () => {
        const shown = await a.spaceShowing(b.machine, b.folder!);
        const p = place({ space: shown });
        const terminal = await a.runTerminal({ argv: ["sh"], cwd: b.folder!, labels: p.labels, ...(b.machine ? { machine: b.machine } : {}) });
        return { terminal, space: p.space };
      });
    });
  };

  it("a folder no space shows: new space and tab ids, herdr.fresh=phone, keep:true, no on, no doc.set or focus calls", async () => {
    const { h, fx } = await actionHost({ features: [probe] });
    const r = await h.post("/api/actions/probe", { requestId: "a", folder: `${fx.home}/nowhere` });
    expect(r.status).toBe(200);
    expect(r.json.terminal).toBe("t20");
    const run = h.core.callsOf("terminal.run");
    expect(run).toHaveLength(1);
    expect(run[0]).toMatchObject({ keep: true, cwd: `${fx.home}/nowhere`, labels: { "herdr.space": r.json.space, "herdr.fresh": "phone", "herdr.seen": "0" } });
    expect(run[0]).not.toHaveProperty("on");
    expect(run[0].labels["herdr.tab"]).toMatch(/^m/);
    expect(run[0].labels["herdr.tab"]).not.toBe(r.json.space);
    expect(run[0].labels["herdr.space"].startsWith("adopt:")).toBe(false);
    expect(run[0].labels).not.toHaveProperty("herdr.placed");
    expect(h.core.calls.map((c) => c.method).filter((m) => !["hello", "events.subscribe", "doc.get", "machine.list", "terminal.run"].includes(m))).toEqual([]);
    expect(h.core.callsOf("doc.set")).toEqual([]);
  });

  it("a folder a space already shows: that space id with a fresh tab id and no herdr.fresh", async () => {
    const { h, fx } = await actionHost({ features: [probe] });
    const r = await h.post("/api/actions/probe", { requestId: "b", folder: `${fx.home}/app` });
    expect(r.json.space).toBe("s2");
    const labels = h.core.callsOf("terminal.run")[0].labels;
    expect(labels).toMatchObject({ "herdr.space": "s2" });
    expect(labels["herdr.tab"]).toMatch(/^m/);
    expect(labels).not.toHaveProperty("herdr.fresh");
  });

  it("a remote machine's terminal runs with on, and its layout is read from that machine", async () => {
    const { h } = await actionHost({ features: [probe] });
    const r = await h.post("/api/actions/probe", { requestId: "c", folder: "/home/dev/code", machine: "devbox" });
    expect(r.status).toBe(200);
    expect(r.json.space).toBe("r1");
    expect(h.core.callsOf("doc.get").some((p) => p.on === "devbox")).toBe(true);
    expect(h.core.callsOf("terminal.run")[0]).toMatchObject({ on: "devbox", labels: { "herdr.space": "r1" } });
  });

  it("an unknown field is rejected and nothing runs; a missing requestId is a 400", async () => {
    const { h } = await actionHost({ features: [probe] });
    const r = await h.post("/api/actions/probe", { requestId: "d", folder: "/x", argv: ["rm"] });
    expect(r).toMatchObject({ status: 400, json: { error: 'Unknown field "argv".' } });
    expect((await h.post("/api/actions/probe", { folder: "/x" })).status).toBe(400);
    expect(h.core.callsOf("terminal.run")).toEqual([]);
  });

  it("the same requestId returns the first result and runs once; another device or id runs again", async () => {
    const { h, fx } = await actionHost({ features: [probe] });
    const body = { requestId: "once", folder: `${fx.home}/nowhere` };
    const a = await h.post("/api/actions/probe", body);
    const b = await h.post("/api/actions/probe", body);
    expect(b.json).toEqual(a.json);
    expect(h.core.callsOf("terminal.run")).toHaveLength(1);
    const c = await h.post("/api/actions/probe", { ...body, requestId: "other" });
    expect(c.json.space).not.toBe(a.json.space);
    expect(h.core.callsOf("terminal.run")).toHaveLength(2);
  });

  it("a failed run is not remembered: the retry runs again; the dedupe expires after 10 minutes", async () => {
    let n = 0;
    const { h, fx } = await actionHost({ features: [probe], scripts: { "terminal.run": () => { if (n++ === 0) throw new Error("boom"); return { address: "t21" }; } } });
    const body = { requestId: "retry", folder: `${fx.home}/nowhere` };
    expect((await h.post("/api/actions/probe", body)).status).toBe(400);
    expect((await h.post("/api/actions/probe", body)).json.terminal).toBe("t21");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + DEDUPE_MS + 1000);
      await h.post("/api/actions/probe", body);
      expect(h.core.callsOf("terminal.run")).toHaveLength(3);
    } finally { vi.useRealTimers(); }
  });
});
