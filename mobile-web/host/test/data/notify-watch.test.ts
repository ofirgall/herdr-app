import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { watchFeature } from "../../src/data/notify-watch.ts";
import { actionHost } from "./actions/fixture.ts";
import { waitFor } from "./helpers.ts";

const sentinel = (home: string, t: string) => join(home, ".local", "state", "herdr-notify", `hc-${t}.watch`);

describe("notify watch routes", () => {
  it("watch writes the sentinel (mode 600) and herdr.watch=1, and the watches fact lists it", async () => {
    const { h, fx } = await actionHost({ features: [watchFeature] });
    expect((await h.get("/api/data/snapshot")).json).toMatchObject({ actions: ["watch"], watches: [] });
    const r = await h.post("/api/notify/watch", { machine: "testbox", address: "t4" });
    expect(r).toMatchObject({ status: 200, json: { address: "t4", watching: true } });
    expect(existsSync(sentinel(fx.home, "t4"))).toBe(true);
    expect(statSync(sentinel(fx.home, "t4")).mode & 0o777).toBe(0o600);
    expect(h.core.callsOf("terminal.label")).toEqual([{ terminal: "t4", labels: { "herdr.watch": "1" } }]);
    expect(h.fake.find("t4")!.labels["herdr.watch"]).toBe("1");
    await waitFor(() => (h.data.hub.snapshot().watches as string[]).length === 1);
    expect(h.data.hub.snapshot().watches).toEqual(["testbox/t4"]);
  });

  it("the watches fact is every watched terminal, including one the desktop watched", async () => {
    const fx = (await import("./actions/fixture.ts")).fixture();
    fx.machine.terminals.find((t) => t.address === "t5")!.labels["herdr.watch"] = "1";
    const { h } = await actionHost({ features: [watchFeature], fx });
    await waitFor(() => (h.data.hub.snapshot().watches as string[]).length === 1);
    expect((await h.get("/api/data/snapshot")).json.watches).toEqual(["testbox/t5"]);
    await h.post("/api/notify/watch", { address: "t3" });
    await waitFor(() => (h.data.hub.snapshot().watches as string[]).length === 2);
    expect(h.data.hub.snapshot().watches).toEqual(["testbox/t3", "testbox/t5"]);
  });

  it("streams a watches event when the set changes", async () => {
    const { h } = await actionHost({ features: [watchFeature] });
    const s = await h.stream("/api/data/events");
    expect((await s.next(1))[0]!.event).toBe("snapshot");
    await h.post("/api/notify/watch", { address: "t3" });
    const evs = await s.next(2);
    expect(evs.some((e) => e.event === "watches" && JSON.stringify(e.data.value) === '["testbox/t3"]')).toBe(true);
  });

  it("unwatch removes the sentinel, writes the label empty and empties the fact", async () => {
    const { h, fx } = await actionHost({ features: [watchFeature] });
    await h.post("/api/notify/watch", { address: "t3" });
    await waitFor(() => (h.data.hub.snapshot().watches as string[]).length === 1);
    const r = await h.del("/api/notify/watch/testbox/t3");
    expect(r).toMatchObject({ status: 200, json: { address: "t3", watching: false } });
    expect(existsSync(sentinel(fx.home, "t3"))).toBe(false);
    expect(h.core.callsOf("terminal.label").at(-1)).toEqual({ terminal: "t3", labels: { "herdr.watch": "" } });
    await waitFor(() => (h.data.hub.snapshot().watches as string[]).length === 0);
  });

  it("refuses a remote terminal with 400 and touches nothing", async () => {
    const { h, fx } = await actionHost({ features: [watchFeature] });
    const msg = { error: "Watching works for this computer's terminals only." };
    expect(await h.post("/api/notify/watch", { machine: "devbox", address: "t2" })).toMatchObject({ status: 400, json: msg });
    expect(await h.post("/api/notify/watch", { address: "devbox/t8" })).toMatchObject({ status: 400, json: msg });
    expect(await h.del(`/api/notify/watch/devbox/${encodeURIComponent("devbox/t8")}`)).toMatchObject({ status: 400, json: msg });
    expect(await h.del("/api/notify/watch/devbox/t8")).toMatchObject({ status: 400, json: msg });
    expect(h.core.callsOf("terminal.label")).toEqual([]);
    expect(existsSync(sentinel(fx.home, "t2"))).toBe(false);
  });

  it("an unknown terminal is 404 and leaves no sentinel; unknown fields are 400; the device token is required", async () => {
    const { h, fx } = await actionHost({ features: [watchFeature] });
    expect((await h.post("/api/notify/watch", { address: "t99" })).status).toBe(404);
    expect(existsSync(sentinel(fx.home, "t99"))).toBe(false);
    expect((await h.post("/api/notify/watch", { address: "t3", argv: ["x"] })).status).toBe(400);
    expect((await h.post("/api/notify/watch", { address: "t3" }, null)).status).toBe(401);
    expect((await h.del("/api/notify/watch/testbox/t3", null)).status).toBe(401);
  });

  it("a failed label write removes the sentinel it just made", async () => {
    const { h, fx } = await actionHost({ features: [watchFeature], scripts: { "terminal.label": () => { throw new Error("no such terminal"); } } });
    expect((await h.post("/api/notify/watch", { address: "t3" })).status).toBe(400);
    expect(existsSync(sentinel(fx.home, "t3"))).toBe(false);
  });
});
