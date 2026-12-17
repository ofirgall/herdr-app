// @vitest-environment jsdom
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpacesScreen } from "../../src/ui/screens/Spaces";
import { setActivity } from "../../src/ui/rows/activity";
import { PrTokens } from "../../src/ui/rows/Tokens";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { parseRoute, showInSpacesHref } from "../../src/ui/route";
import { $, $$, byText, click, mount } from "./render";
import { agentRecord, makeServices, until } from "./setup";

let cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0)) await f();
  closeAllSheets();
  setActivity("vps", "t1", []);
  history.replaceState(null, "", "#/");
});

const block = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });
const sp = (id: string, name: string, terminals: string[] = []) => ({
  id, name, folder: `/code/${name}`,
  tabs: terminals.length ? [{ id: `${id}-c`, name: "", root: { id: `${id}-r`, type: "row", children: terminals.map((t) => block(`${id}-${t}`, t)) } }] : [],
});
const meta = (spaces: Record<string, unknown> = {}, groups: unknown[] = []) => ({ v: 1, spaces, groups });

async function screen(doc: unknown, metaDoc: unknown, terminals: unknown[], props: Record<string, unknown> = {}, extra: Record<string, any> = {}) {
  const env = makeServices({
    vps: { terminals, setup: (peer) => { peer.on("doc.get", (p: any) => ({ value: p.name === "herdr-app" ? doc : p.name === "herdr.space-meta" ? metaDoc : null, version: 1 })); } },
    ...extra,
  });
  await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
  await until(() => (env.services.machines.get("vps")?.state.layout.spaces.length ?? 0) > 0 || !(doc as any)?.spaces?.length, "layout");
  const m = await mount(env.services, <SpacesScreen {...props} />);
  cleanup.push(m.unmount, () => env.services.machines.dispose());
  return { ...env, ...m };
}

const term = [agentRecord("t1", "blocked", { turn: 1, title: "Allow edit?" }), agentRecord("t2", "working"), agentRecord("t3", "idle", { turn: 0 })];
const base = { spaces: [sp("a", "api", ["t1"]), sp("b", "web", ["t2"]), sp("c", "docs", ["t3"])] };

describe("spaces tree", () => {
  it("renders machine > group > space > agent in tree order, with the blocked count and no find box", async () => {
    const m = await screen(base, meta({ a: { group: "g1" }, b: { group: "g1" } }, [{ id: "g1", name: "work", machine: null }]), term);
    expect($(m.root, "input.find")).toBeNull();
    expect($$(m.root, ".mname").map((e) => e.textContent)).toEqual(["vps"]);
    expect($$(m.root, ".ghead .gname").map((e) => e.textContent)).toEqual(["work", "Ungrouped"]);
    expect($$(m.root, ".sname").map((e) => e.textContent)).toEqual(["api", "web", "docs"]);
    expect($(m.root, ".subtitle")!.textContent).toContain("3 agents · 1 blocked");
    const blocked = $(m.root, "[data-space='a']")!;
    expect(blocked.classList.contains("blocked")).toBe(true);
    expect($(blocked, ".arow .line3")!.textContent).toBe("Allow edit?");
  });

  it("folding a group keeps counts and the blocked agent visible in its header; the fold is kept on the phone", async () => {
    const m = await screen(base, meta({ a: { group: "g1" }, b: { group: "g1" } }, [{ id: "g1", name: "work", machine: null }]), term);
    await click($$(m.root, ".ghead")[0]!);
    const head = $$(m.root, ".ghead")[0]!;
    expect(head.textContent).toContain("2 spaces");
    expect($(head, ".count.blocked")!.textContent).toBe("1");
    expect($(head, ".count.working")!.textContent).toBe("1");
    expect($$(m.root, ".sname").map((e) => e.textContent)).toEqual(["docs"]);
    expect(m.store.getPref("spaces.folds")).toContain("g:");
    for (const p of m.peers.values()) expect(p.methods()).not.toContain("doc.set");
  });

  it("a card's chevron folds only its agents; tapping the header opens the Space screen", async () => {
    const m = await screen(base, meta(), term);
    const card = $(m.root, "[data-space='a']")!;
    await click($(card, ".fold-btn"));
    expect($(card, ".arow")).toBeNull();
    expect($(card, ".thead .count.blocked")).not.toBeNull();
    await click($(card, ".thead"));
    expect(location.hash).toBe("#/space/vps/a");
  });

  it("the header + opens New agent prefilled for the space; a group's + opens New space with the group", async () => {
    const m = await screen(base, meta({ a: { group: "g1" } }, [{ id: "g1", name: "work", machine: null }]), term);
    await click($(m.root, "[data-space='a'] .thead .plus-btn"));
    expect(location.hash).toBe("#/new?machine=vps&space=a");
    await click($$(m.root, ".ghead .plus-btn")[0]!);
    expect(location.hash).toContain("#/new-space");
    expect(location.hash).toContain("group=g1");
  });

  it("worktrees nest to depth 2; deeper ones are one counted row opening a rooted tree", async () => {
    const doc = { spaces: [sp("r", "root"), sp("w1", "w1"), sp("w2", "w2"), sp("w3", "w3", ["t1"])] };
    const m = await screen(doc, meta({ w1: { parent: "r" }, w2: { parent: "w1" }, w3: { parent: "w2" } }), [agentRecord("t1", "blocked", { turn: 1 })]);
    expect($$(m.root, ".tcard").map((e) => e.getAttribute("data-space"))).toEqual(["r", "w1", "w2"]);
    const row = $(m.root, ".deeper")!;
    expect(row.textContent).toContain("1 worktree nested deeper");
    expect($(row, ".count.blocked")).not.toBeNull();
    expect(row.getAttribute("href")).toBe("#/spaces/vps/w2");
    const rooted = await mount(m.services, <SpacesScreen root={{ machineId: "vps", spaceId: "w2" }} />);
    cleanup.push(rooted.unmount);
    expect($$(rooted.root, ".tcard").map((e) => e.getAttribute("data-space"))).toEqual(["w2", "w3"]);
  });

  it("minimized spaces collapse into a more row that opens a sheet", async () => {
    const m = await screen(base, meta({ c: { minimized: true } }), term);
    const row = $(m.root, ".more-row")!;
    expect(row.textContent).toContain("+1 more space");
    expect($$(m.root, ".sname").map((e) => e.textContent)).toEqual(["api", "web"]);
    await click(row);
    expect(sheets.value.length).toBe(1);
  });

  it("long-press and ⋯ open the stub sheets; #N opens the PR sheet", async () => {
    const m = await screen(base, meta(), term);
    await click($(m.root, ".arow .more"));
    expect(sheets.value.length).toBe(1);
    closeAllSheets();
    const pr = { number: 7, url: "https://github.com/o/r/pull/7", tokens: [{ kind: "ci", text: "✗", tone: "blocked", tip: "Checks failed", color: "ci_fail" }, { kind: "id", text: "#7", tone: "index", tip: "t", color: "id", url: "https://github.com/o/r/pull/7" }] };
    const p = await mount(m.services, <PrTokens pr={pr} machineId="vps" />);
    cleanup.push(p.unmount);
    await click($(p.root, "button.id"));
    expect(sheets.value.length).toBe(1);
  });
});

describe("subagent and shell lines", () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, kind: "subagent" as const, state: "running", description: `job ${i}`, startedMs: Date.now() - 5000 }));

  it("a chip unfolds up to 3 lines and +N more opens the agent sheet", async () => {
    const m = await screen(base, meta(), term);
    await act(() => { setActivity("vps", "t1", [...lines(5), { id: "sh", kind: "shell", state: "running", description: "npm run dev" }]); });
    expect($(m.root, ".chipx.subagent")!.textContent).toContain("5");
    expect($(m.root, ".chipx.shell")!.textContent).toContain("1");
    expect($(m.root, ".alines")).toBeNull();
    await click($(m.root, ".chipx.subagent"));
    expect($$(m.root, ".aline").length).toBe(3);
    expect(byText(m.root, ".amore", "+3 more")).not.toBeNull();
    await click($(m.root, ".amore"));
    expect(sheets.value.length).toBe(1);
  });

  it("the menu switch shows the lines of every agent", async () => {
    const m = await screen(base, meta(), term);
    await act(() => { setActivity("vps", "t1", lines(2)); });
    await click($(m.root, ".menu-btn"));
    expect(sheets.value.length).toBe(1);
    m.store.setPref("spaces.lines.all", "1");
    await act(() => { setActivity("vps", "t1", lines(2)); });
    expect($$(m.root, ".aline").length).toBe(2);
  });
});

describe("link tokens", () => {
  it("tapping a link token opens the URL and not the terminal", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    cleanup.push(() => open.mockRestore());
    const rec = { ...agentRecord("t1", "working"), labels: { "herdr.seen": "0", "herdr.link.DR-12": "https://tracker/DR-12" } };
    const m = await screen(base, meta(), [rec]);
    const before = location.hash;
    await click($(m.root, ".arow .tok.link"));
    expect(open).toHaveBeenCalledWith("https://tracker/DR-12", "_blank", "noopener,noreferrer");
    expect(location.hash).toBe(before);
  });
});

describe("connection states", () => {
  it("a machine with no spaces says so and offers New space there", async () => {
    const m = await screen({ spaces: [] }, null, []);
    expect(m.root.textContent).toContain("No spaces on this machine yet");
    expect(byText(m.root, "button", "New space there")).not.toBeNull();
  });

  it("an unreachable machine folds to its header with a reason and Retry", async () => {
    const env = makeServices({ vps: {} }, { open: async () => { throw new Error("down"); } });
    const m = await mount(env.services, <SpacesScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    await until(() => !!$(m.root, ".mhead .retry"), "retry");
    expect($(m.root, ".mhead .mreason")!.textContent).not.toBe("");
    expect($(m.root, ".tcard")).toBeNull();
  });
});

describe("Show in Spaces", () => {
  it("routes with a focus query", () => {
    const h = showInSpacesHref("host:m", "mb-air/t3");
    expect(parseRoute(h)).toEqual({ name: "spaces", focus: { machineId: "host:m", address: "mb-air/t3" } });
    expect(parseRoute("#/spaces")).toEqual({ name: "spaces" });
  });

  it("scrolls to and flashes the agent, unfolding its card but not its group", async () => {
    const scroll = vi.fn();
    (Element.prototype as any).scrollIntoView = scroll;
    cleanup.push(() => { delete (Element.prototype as any).scrollIntoView; });
    const groups = [{ id: "g1", name: "work", machine: null }];
    const metaDoc = meta({ a: { group: "g1" } }, groups);
    const m0 = await screen(base, metaDoc, term);
    m0.store.setPref("spaces.folds", JSON.stringify({ "s:a": true }));
    await m0.unmount();
    const m = await mount(m0.services, <SpacesScreen focus={{ machineId: "vps", address: "t1" }} />);
    cleanup.push(m.unmount);
    await until(() => !!$(m.root, ".arow.flash"), "flash");
    expect(m0.store.getPref("spaces.folds") ?? "").not.toContain("s:a");
    await until(() => scroll.mock.calls.length > 0, "scroll");
  });

  it("an agent in a folded group flashes the group header and leaves the group folded", async () => {
    const scroll = vi.fn();
    (Element.prototype as any).scrollIntoView = scroll;
    cleanup.push(() => { delete (Element.prototype as any).scrollIntoView; });
    const m0 = await screen(base, meta({ a: { group: "g1" } }, [{ id: "g1", name: "work", machine: null }]), term);
    await click($$(m0.root, ".ghead")[0]!);
    await m0.unmount();
    const m = await mount(m0.services, <SpacesScreen focus={{ machineId: "vps", address: "t1" }} />);
    cleanup.push(m.unmount);
    await until(() => !!$(m.root, ".ghead.flash"), "group flash");
    expect(m0.store.getPref("spaces.folds")).toContain("g:");
  });
});
