import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../../src/demo/host-data";
import { buildActivity, buildGitSource, buildTreeHost, type FeedSession } from "../../src/host/tree-feed";
import type { CreateFact } from "../../src/host/data";

const vps: FeedSession = { config: { id: "vps", name: "vps" }, state: { layout: { spaces: [{ id: "s-api", folder: "/home/me/code/api" }, { id: "s-web-1", folder: "/home/me/code/web-wt/checkout-v2" }] } } };
const studio: FeedSession = { config: { id: "host:studio", name: "studio" }, state: { layout: { spaces: [{ id: "mb/s1", folder: "/x", machine: "mb" }] }, remotes: [{ name: "mb" }] } };
const snap = demoSnapshot(1_000_000);

describe("host feeds", () => {
  it("git: a space by its folder, an agent by its summary's folder; unknown is null", () => {
    const g = buildGitSource(snap, [vps]);
    expect(g.space!("s-api")).toMatchObject({ repo: "acme/app", branch: "mobile-tree", ahead: 2, linked: false });
    expect(g.space!("s-web-1")).toMatchObject({ branch: "checkout-v2", linked: true });
    expect(g.space!("nope")).toBeNull();
    expect(g.agent!("t11")).toMatchObject({ branch: "fix-login" });
    expect(g.agent!("t99")).toBeNull();
  });

  it("git: a reached machine's space and terminal are keyed by its name", () => {
    const places = { "mb|/x": { machine: "mb", folder: "/x", repo: "r", top: "/x", branch: "b", ahead: 0, behind: 0, linked: false } };
    const agents = { "mb/t1": { ...snap.agents["vps/t1"]!, folder: "/x" } };
    const g = buildGitSource({ agents, places }, [studio]);
    expect(g.space!("mb/s1")).toMatchObject({ branch: "b" });
    expect(g.agent!("mb/t1")).toMatchObject({ branch: "b" });
  });

  it("git: the checkout top of a folder on a space's machine, undefined when unknown", () => {
    const places = { "mb|/x/sub": { machine: "mb", folder: "/x/sub", repo: "r", top: "/x", branch: "b", ahead: 0, behind: 0, linked: false } };
    const g = buildGitSource({ agents: {}, places }, [studio]);
    expect(g.top!("mb/s1", "/x/sub")).toBe("/x");
    expect(g.top!("mb/s1", "/elsewhere")).toBeUndefined();
    expect(g.top!("nope", "/x/sub")).toBeUndefined();
  });

  it("activity: subagent and shell lines per session and address, reached machines qualified", () => {
    const feeds = buildActivity({ ...snap.agents, "mb/t5": snap.agents["vps/t1"]! }, [vps, studio]);
    const t1 = feeds.find((f) => f.machineId === "vps" && f.address === "t1")!;
    expect(t1.lines.filter((l) => l.kind === "subagent" && l.state === "running")).toHaveLength(1);
    expect(t1.lines.find((l) => l.kind === "shell")).toMatchObject({ description: "npm run dev" });
    expect(feeds.some((f) => f.machineId === "host:studio" && f.address === "mb/t5")).toBe(true);
    expect(feeds.find((f) => f.address === "t12")).toBeUndefined();
  });

  it("tree host: creates and uncovered jobs, failed ones only for 10 s; watched by address", () => {
    const c = (o: Partial<CreateFact>): CreateFact => ({ id: "c", branch: "b", repo: "/r", space: "", state: "creating", name: "b", ...o });
    const h = buildTreeHost({
      creates: [c({ id: "c1" }), c({ id: "c2", state: "ready" }), c({ id: "c3", state: "failed", failedAt: 995_000 }), c({ id: "c4", state: "failed", failedAt: 1_000_000 - 20_000 })],
      jobs: [{ id: "j1", name: "b", repoPath: "/r", stage: null }, { id: "j2", name: "other", repoPath: "/r", stage: "fetch" }],
      watches: ["vps/t11"],
    }, [vps], 1_000_000);
    expect(h.creating!.map((x) => x.id)).toEqual(["c1", "c3", "job:j2"]);
    expect(h.creating![1]).toMatchObject({ failed: true });
    expect(h.creating![2]).toMatchObject({ stage: "fetch" });
    expect(h.watched!("t11")).toBe(true);
    expect(h.watched!("t1")).toBe(false);
    expect(buildTreeHost({ creates: [], jobs: [], watches: [] }, [vps], 0)).toEqual({});
  });
});
