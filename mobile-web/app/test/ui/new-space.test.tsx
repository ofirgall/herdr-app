// @vitest-environment jsdom
/** The + sheet, the New space flow (three steps), creating rows and the "New space there / in group" entries. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "preact/test-utils";
import { demoHostFetch } from "../../src/demo/host";
import { FAILED_MS } from "../../src/host/data";
import { buildTreeHost } from "../../src/host/tree-feed";
import { HostApi, type FetchLike } from "../../src/host/api";
import { PairingStore } from "../../src/host/pairing";
import { hrefOf, parseRoute } from "../../src/ui/route";
import { NewSpaceScreen, flow } from "../../src/ui/screens/NewSpace";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { openNewSheet } from "../../src/ui/sheets/NewSheet";
import { openGroupSheet } from "../../src/ui/sheets/GroupSheet";
import { openMachineSheet } from "../../src/ui/sheets/MachineSheet";
import { CreatingRow } from "../../src/ui/rows/CreatingRow";
import { toasts } from "../../src/ui/toasts";
import { $, $$, byText, click, mount, typeInto } from "./render";
import { config, makeServices, MemoryStorage, until } from "./setup";

let cleanup: (() => unknown)[] = [];
beforeEach(() => { location.hash = "#/"; toasts.value = []; });
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); closeAllSheets(); });

const demo = demoHostFetch({ machines: () => [], excluded: () => [] });
interface Rig { options?: unknown; posts: any[]; answer: (body: any) => Response | undefined; fail: Set<string> }
function rig(): { api: HostApi; r: Rig } {
  const r: Rig = { posts: [], answer: () => undefined, fail: new Set() };
  const f: FetchLike = async (input, init) => {
    const path = new URL(input, "http://x").pathname;
    if (r.fail.has(path)) return new Response(JSON.stringify({ error: "nope" }), { status: 500, headers: { "content-type": "application/json" } });
    if (r.options && path === "/api/new-space/options") return json(200, r.options);
    if (init?.method === "POST" && path === "/api/actions/new-space") {
      const body = JSON.parse(String(init.body));
      r.posts.push(body);
      const a = r.answer(body);
      if (a) return a;
    }
    return demo(input, init);
  };
  return { api: new HostApi(f), r };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function env(o: { host?: boolean; props?: Record<string, string> } = {}) {
  const host = o.host !== false;
  const { api, r } = rig();
  const pairing = new PairingStore(new MemoryStorage());
  if (host) pairing.set({ token: "demo-x", device: { name: "p", fingerprint: "f" }, computer: "studio", pairedAt: "", excluded: [] });
  const s = makeServices({ vps: {} }, { configs: [config("vps", { name: "studio", source: "host", hostComputer: "studio" })], extra: { hostData: host, api, pairing, hostDataOptions: { stream: { idleMs: 0 } } } });
  cleanup.push(() => s.services.machines.dispose(), () => s.services.hostData?.dispose());
  const m = await mount(s.services, <><NewSpaceScreen {...o.props} /><Stack /></>);
  cleanup.push(m.unmount);
  if (host) await until(() => s.services.hostData!.state.value === "live", "live");
  return { ...s, ...m, r };
}
function Stack() { return <>{sheets.value.at(-1)}</>; }
const step = (root: ParentNode) => $(root, ".ns-step")!.textContent;
const next = async (root: ParentNode) => { await click(byText(root, "button", "Next")); };
const card = (root: ParentNode, name: string) => $$(root, ".ns-card").find((c) => $(c, ".ns-card-name")!.textContent!.startsWith(name))!;
async function toStep2(e: Awaited<ReturnType<typeof env>>) {
  await until(() => !!byText(e.root, "button", "Next") && !(byText(e.root, "button", "Next") as HTMLButtonElement).disabled, "options");
  await next(e.root);
}

describe("route", () => {
  it("new-space keeps its presets, search its chats flag", () => {
    const r = { name: "new-space", machineId: "m 1", on: "vps", group: "g-work", folder: "/a b" } as const;
    expect(parseRoute(hrefOf(r))).toEqual(r);
    expect(parseRoute("#/new-space")).toEqual({ name: "new-space" });
    expect(parseRoute(hrefOf({ name: "search", chats: true }))).toEqual({ name: "search", chats: true });
    expect(parseRoute("#/search")).toEqual({ name: "search" });
  });
});

describe("New sheet", () => {
  it("without a host: New agent in an open space and Add a machine only", async () => {
    const e = await env({ host: false });
    await act(() => { openNewSheet(); });
    expect($$(document, ".sheet .menu-item").map((b) => b.textContent)).toEqual(["New agent in an open space", "Add a machine"]);
    await click(byText(document, ".menu-item", "Add a machine"));
    expect(location.hash).toBe("#/machines/add");
    void e;
  });

  it("with a host: New space first, then the rest", async () => {
    await env();
    await act(() => { openNewSheet(); });
    expect($$(document, ".sheet .menu-item").map((b) => b.textContent)).toEqual([
      "New space", "New agent in an open space", "Resume a past chat", "New worktree of…", "Open an existing worktree…", "Add a machine",
    ]);
    await click(byText(document, ".menu-item", "Resume a past chat"));
    expect(location.hash).toBe("#/search?chats=1");
  });
});

describe("step 1", () => {
  it("tiles in the host's order, the default tagged; Terminal disables the first message with its reason", async () => {
    const e = await env();
    await until(() => $$(e.root, ".ns-tiles .agent-opt").length === 3, "tiles");
    expect($$(e.root, ".ns-tiles .agent-opt").map((t) => t.textContent)).toEqual(["Claude Codedefault", "Terminal", "Codex"]);
    expect(($(e.root, "textarea") as HTMLTextAreaElement).disabled).toBe(false);
    await click(byText(e.root, "button", "Terminal"));
    expect(($(e.root, "textarea") as HTMLTextAreaElement).disabled).toBe(true);
    expect($(e.root, '[data-testid="task-reason"]')!.textContent).toBe("A terminal takes no first message: it's a plain shell.");
    expect($(e.root, '[data-testid="tip"]')!.textContent).toBe("A plain shell, nothing else started");
  });

  it("a default that is a command line cannot take a message either", async () => {
    const { api, r } = rig();
    r.options = { tiles: [{ key: "default", name: "AI", tag: "default", takesTask: false }, { key: "terminal", name: "Terminal", tag: null, takesTask: false }], cards: [], suggestedBranch: "wip-1", ez: true };
    const pairing = new PairingStore(new MemoryStorage());
    pairing.set({ token: "demo-x", device: { name: "p", fingerprint: "f" }, computer: "studio", pairedAt: "", excluded: [] });
    const s = makeServices({}, { extra: { hostData: false, api, pairing } });
    const m = await mount(s.services, <NewSpaceScreen />);
    cleanup.push(m.unmount, () => s.services.machines.dispose());
    await until(() => $$(m.root, ".ns-tiles .agent-opt").length === 2, "tiles");
    expect($(m.root, '[data-testid="task-reason"]')!.textContent).toBe("AI runs a command line, which can't take a first message. Pick an agent to give it one.");
  });

  it("could not check installed agents: says so and still offers Terminal", async () => {
    const { api, r } = rig();
    r.fail.add("/api/new-space/options");
    const pairing = new PairingStore(new MemoryStorage());
    pairing.set({ token: "demo-x", device: { name: "p", fingerprint: "f" }, computer: "studio", pairedAt: "", excluded: [] });
    const s = makeServices({}, { extra: { hostData: false, api, pairing } });
    const m = await mount(s.services, <NewSpaceScreen />);
    cleanup.push(m.unmount, () => s.services.machines.dispose());
    await until(() => !!byText(m.root, ".hint", "Could not check installed agents."), "message");
    expect($$(m.root, ".ns-tiles .agent-opt").map((t) => t.textContent)).toEqual(["Terminaldefault"]);
  });

  it("links to Resume and New agent", async () => {
    const e = await env();
    expect($(e.root, 'a[href="#/search?chats=1"]')).not.toBeNull();
    expect($(e.root, 'a[href="#/new"]')).not.toBeNull();
  });
});

describe("step 2", () => {
  it("machine chips (a down one dimmed, says so with Open Machines), cards in the host's order", async () => {
    const e = await env();
    await toStep2(e);
    expect(step(e.root)).toBe("Where?");
    expect($$(e.root, ".chips .chip").map((c) => c.textContent)).toEqual(["This computer", "vps", "mac"]);
    await until(() => $$(e.root, ".ns-card").length === 4, "cards");
    expect($$(e.root, ".ns-card-name").map((n) => n.textContent!.trim().split(" ")[0])).toEqual(["site", "api", "ios", "notes"]);
    expect(card(e.root, "site").textContent).toContain("open");
  });

  it("searching adds projects not opened yet; a typed path is the first card, 'use this folder'", async () => {
    const e = await env();
    await toStep2(e);
    await until(() => $$(e.root, ".ns-card").length === 4, "cards");
    await typeInto($(e.root, ".ns-search"), "scratch");
    await until(() => !!byText(e.root, ".ns-tag", "not opened yet"), "workspace card");
    await typeInto($(e.root, ".ns-search"), "~/code/scratch2");
    const first = $$(e.root, ".ns-card")[0]!;
    expect(first.textContent).toContain("scratch2");
    expect($(first, ".ns-tag")!.textContent).toBe("use this folder");
    await typeInto($(e.root, ".ns-search"), "zzzzqq");
    expect($(e.root, ".ns-card")?.textContent ?? "").not.toContain("site");
  });

  it("nothing found says to paste a path", async () => {
    const e = await env();
    await toStep2(e);
    await until(() => $$(e.root, ".ns-card").length === 4, "cards");
    await typeInto($(e.root, ".ns-search"), "qqqzzz");
    expect(byText(e.root, ".hint", "Nothing found. Paste a folder's full path.")).not.toBeNull();
  });

  it("a machine that is not connected: no switch, the sentence and Open Machines", async () => {
    const e = await env();
    await toStep2(e);
    e.services.hostData!.machineTools.value = { ...e.services.hostData!.machineTools.value, mac: { reachable: false, fr: null } };
    await act(async () => {});
    await click(byText(e.root, ".chip", "mac"));
    expect($(e.root, '[data-testid="down"]')!.textContent).toContain("mac is not connected.");
    expect($(e.root, '[data-testid="down"] a')!.getAttribute("href")).toBe("#/machines");
    expect(flow.value.machine).toBeNull();
  });

  it("Back keeps the choices", async () => {
    const e = await env();
    await until(() => $$(e.root, ".ns-tiles .agent-opt").length === 3, "tiles");
    await click(byText(e.root, "button", "Codex"));
    await typeInto($(e.root, "textarea"), "fix it");
    await next(e.root);
    await click($(e.root, "button.back"));
    expect(step(e.root)).toBe("What do you want to run?");
    expect(($(e.root, "textarea") as HTMLTextAreaElement).value).toBe("fix it");
    expect($(e.root, '.agent-opt.on')!.textContent).toContain("Codex");
  });
});

describe("step 3", () => {
  async function toStep3(e: Awaited<ReturnType<typeof env>>, name = "api") {
    await toStep2(e);
    await until(() => $$(e.root, ".ns-card").length === 4, "cards");
    await click($(card(e.root, name), ".ns-card-main"));
    await until(() => step(e.root) === "Branch and options", "step 3");
  }

  it("the branch is prefilled, validated with the desktop's messages, recent branches are chips with marks", async () => {
    const e = await env();
    await toStep3(e);
    await click($(e.root, 'input[role="switch"]'));
    expect(($(e.root, 'input[aria-label="Branch"]') as HTMLInputElement).value).toMatch(/^wip-\d{4}$/);
    expect($(e.root, ".field .hint")!.textContent).toBe("from main");
    await until(() => $$(e.root, '[aria-label="Recent branches"] .chip').length === 4, "branches");
    expect($$(e.root, '[aria-label="Recent branches"] .chip').map((c) => c.textContent)).toEqual(["mobile-tree open", "fix-login has a folder", "dark-mode on origin", "main"]);
    await typeInto($(e.root, 'input[aria-label="Branch"]'), "x y");
    expect($(e.root, '[role="alert"]')!.textContent).toBe("'x y' is not a valid branch name: no spaces.");
    expect(($(e.root, 'button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
    await typeInto($(e.root, 'input[aria-label="Branch"]'), "");
    expect($(e.root, '[role="alert"]')!.textContent).toBe("Type a branch name.");
    await click(byText(e.root, ".chip", "fix-login has a folder"));
    expect($(e.root, 'button[type="submit"]')!.textContent).toBe("Open branch in a space");
    expect($(e.root, "[data-testid=branch-tip]")!.textContent).toBe("This branch already has a folder. Create opens a space there.");
    await click(byText(e.root, ".chip", "mobile-tree open"));
    expect($(e.root, "[data-testid=branch-tip]")!.textContent).toBe("This branch already has a space. Create shows it.");
    await click(byText(e.root, ".chip", "dark-mode on origin"));
    expect($(e.root, "[data-testid=branch-tip]")!.textContent).toContain("on origin");
    await click(byText(e.root, ".chip", "fix-login has a folder"));
    await typeInto($(e.root, 'input[aria-label="Branch"]'), "new-one");
    expect($(e.root, 'button[type="submit"]')!.textContent).toBe("Create branch and space");
    expect($(e.root, "[data-testid=branch-tip]")).toBeNull();
  });

  it("an unregistered project says it is added to ez's list", async () => {
    const e = await env();
    await toStep2(e);
    await typeInto($(e.root, ".ns-search"), "/Users/me/code/scratch");
    await until(() => $$(e.root, ".ns-card").length > 0, "typed");
    await click($(e.root, ".ns-card-main"));
    await until(() => step(e.root) === "Branch and options", "step 3");
    expect(e.root.textContent).toContain("The project is added to ez's list.");
  });

  it("More options: space name and tab name, no background switch", async () => {
    const e = await env();
    await toStep3(e);
    await click(byText(e.root, "button", "More options"));
    expect($(e.root, 'input[aria-label="Space name"]')).not.toBeNull();
    expect($(e.root, 'input[aria-label="First tab name"]')).not.toBeNull();
    expect(e.root.textContent).not.toMatch(/background/i);
  });

  it("a folder that is not in git skips step 3 and creates at once", async () => {
    const e = await env();
    await toStep2(e);
    await until(() => $$(e.root, ".ns-card").length === 4, "cards");
    e.r.answer = () => json(200, { terminal: "t9", space: "s9" });
    await click($(card(e.root, "notes"), ".ns-card-main"));
    await until(() => e.r.posts.length === 1, "post");
    expect(e.r.posts[0]).toMatchObject({ folder: "/Users/me/notes", tile: "claude" });
    await until(() => location.hash.startsWith("#/t/"), "terminal");
  });
});

describe("create", () => {
  async function ready(e: Awaited<ReturnType<typeof env>>) { await toStep2(e); await until(() => $$(e.root, ".ns-card").length === 4, "cards"); }
  const start = (e: Awaited<ReturnType<typeof env>>, name: string) => click($(card(e.root, name), ".ns-start"));

  it("Start ▸ makes the space and opens its terminal", async () => {
    const e = await env();
    e.r.answer = () => json(200, { terminal: "t5", space: "m1" });
    await toStep2(e);
    await until(() => $$(e.root, ".ns-card").length === 4, "cards");
    await start(e, "site");
    await until(() => location.hash === "#/t/vps/t5", "terminal");
    expect(e.r.posts[0]).toMatchObject({ folder: "/Users/me/code/site", tile: "claude" });
    expect(typeof e.r.posts[0].requestId).toBe("string");
    expect(e.r.posts[0].machine).toBeUndefined();
  });

  it("a branch through ez: toast, Spaces, nothing opened", async () => {
    const e = await env();
    e.r.answer = () => json(200, { creating: "c1", space: "m2" });
    await ready(e);
    await click($(card(e.root, "api"), ".ns-card-main"));
    await until(() => step(e.root) === "Branch and options", "step 3");
    await click($(e.root, 'input[role="switch"]'));
    await typeInto($(e.root, 'input[aria-label="Branch"]'), "inbox-swipe");
    await click($(e.root, 'button[type="submit"]'));
    await until(() => location.hash === "#/spaces", "spaces");
    expect(e.r.posts[0]).toMatchObject({ folder: "/Users/me/code/api", branch: "inbox-swipe" });
    expect(toasts.value.map((t) => t.text)).toEqual(["Creating inbox-swipe · Its space opens when the worktree is ready."]);
  });

  it("an existing branch's space: focus opens that space", async () => {
    const e = await env();
    e.r.answer = () => json(200, { focus: "s-site", space: "s-site" });
    await ready(e);
    await click($(card(e.root, "api"), ".ns-card-main"));
    await until(() => step(e.root) === "Branch and options", "step 3");
    await click($(e.root, 'input[role="switch"]'));
    await typeInto($(e.root, 'input[aria-label="Branch"]'), "mobile-tree");
    await click($(e.root, 'button[type="submit"]'));
    await until(() => location.hash === "#/space/vps/s-site", "space");
  });

  it("an error shows in the red bar and keeps every choice", async () => {
    const e = await env();
    e.r.answer = () => json(400, { error: "Could not create the branch: x" });
    await ready(e);
    await click($(card(e.root, "api"), ".ns-card-main"));
    await until(() => step(e.root) === "Branch and options", "step 3");
    await click($(e.root, 'input[role="switch"]'));
    await typeInto($(e.root, 'input[aria-label="Branch"]'), "boom");
    await click($(e.root, 'button[type="submit"]'));
    await until(() => !!$(e.root, ".error"), "error");
    expect($(e.root, ".error")!.textContent).toBe("Could not create the branch: x");
    expect(($(e.root, 'input[aria-label="Branch"]') as HTMLInputElement).value).toBe("boom");
    expect(location.hash).toBe("#/");
  });

  it("opened from a group: the new space joins it on this phone, in both answers", async () => {
    const e = await env({ props: { machineId: "vps", group: "g-work" } });
    e.r.answer = () => json(200, { terminal: "t5", space: "m3" });
    await ready(e);
    await start(e, "site");
    await until(() => location.hash === "#/t/vps/t5", "terminal");
    expect(e.store.layout.ops("vps")).toEqual([{ kind: "setGroup", space: "m3", group: "g-work" }]);
    // the creating answer
    e.r.answer = () => json(200, { creating: "c2", space: "m4" });
    location.hash = "#/";
    await act(() => { flow.value = { ...flow.value, step: 2 }; });
    await start(e, "api");
    await until(() => location.hash === "#/spaces", "spaces");
    expect(e.store.layout.ops("vps").map((o: any) => o.space)).toEqual(["m3", "m4"]);
  });
});

describe("creating rows", () => {
  const sess = [] as never[];
  it("creating, then failed for 10 s, then gone; ready rows are not shown", () => {
    const create = (state: "creating" | "ready" | "failed", failedAt?: number) => ({ id: "c1", branch: "b", repo: "/r", space: "s", state, name: "b", ...(failedAt ? { failedAt } : {}) });
    const rows = (c: any, now: number) => buildTreeHost({ creates: [c], jobs: [], watches: [] }, sess, now).creating?.map((x) => ({ name: x.name, failed: !!x.failed }));
    expect(rows(create("creating"), 1000)).toEqual([{ name: "b", failed: false }]);
    expect(rows(create("ready"), 1000)).toBeUndefined();
    expect(rows(create("failed", 1000), 1000 + FAILED_MS - 1)).toEqual([{ name: "b", failed: true }]);
    expect(rows(create("failed", 1000), 1000 + FAILED_MS)).toBeUndefined();
  });

  it("the row says creating… with the stage, or failed (pink); not a link", async () => {
    const { services } = makeServices({});
    const a = await mount(services, <CreatingRow node={{ kind: "creating", key: "c:c1", name: "inbox-swipe", stage: "fetching origin" }} />);
    cleanup.push(a.unmount);
    expect($(a.root, ".creating")!.textContent).toBe("inbox-swipe" + "creating… fetching origin");
    expect($(a.root, ".creating.failed")).toBeNull();
    expect($(a.root, "a, button")).toBeNull();
    const b = await mount(services, <CreatingRow node={{ kind: "creating", key: "c:c2", name: "dark-mode", failed: true }} />);
    cleanup.push(b.unmount);
    expect($(b.root, ".creating.failed")!.textContent).toBe("dark-modefailed");
  });
});

describe("entries that open the flow", () => {
  it("the machine sheet's New space there carries the machine", async () => {
    const e = await env();
    await until(() => e.services.machines.list().every((x) => x.state.status.kind === "connected"), "connected");
    await act(() => { openMachineSheet({ machineId: "vps" }); });
    await click(byText(document, ".menu-item", "New space there"));
    expect(location.hash).toBe("#/new-space?m=vps");
  });

  it("the group sheet's New space in <group> carries machine and group; Ungrouped has none", async () => {
    const meta = { v: 1, groups: [{ id: "g-work", name: "work" }], spaces: { "s-a": { group: "g-work" } } };
    const layout = { spaces: [{ id: "s-a", name: "a", folder: "/a", tabs: [] }, { id: "s-b", name: "b", folder: "/b", tabs: [] }] };
    const { api } = rig();
    const pairing = new PairingStore(new MemoryStorage());
    pairing.set({ token: "demo-x", device: { name: "p", fingerprint: "f" }, computer: "studio", pairedAt: "", excluded: [] });
    const s = makeServices({ vps: { setup: (peer) => { peer.on("doc.get", (p: any) => ({ value: p.name === "herdr-app" ? layout : p.name === "herdr.space-meta" ? meta : null, version: 1 })); } } },
      { configs: [config("vps", { name: "studio", source: "host", hostComputer: "studio" })], extra: { hostData: true, api, pairing, hostDataOptions: { stream: { idleMs: 0 } } } });
    cleanup.push(() => s.services.machines.dispose(), () => s.services.hostData?.dispose());
    const m = await mount(s.services, <Stack />);
    cleanup.push(m.unmount);
    await until(() => s.services.hostData!.state.value === "live" && s.services.machines.list().every((x) => x.state.status.kind === "connected"), "ready");
    await act(() => { openGroupSheet({ machineId: "vps", groupId: "g-work" }); });
    await click(byText(document, ".menu-item", "New space in work"));
    expect(location.hash).toBe("#/new-space?m=vps&group=g-work");
    await act(() => { openGroupSheet({ machineId: "vps", groupId: "" }); });
    expect(byText(document, ".menu-item", "New space in Ungrouped")).toBeNull();
  });

  it("without a host there is no New space there", async () => {
    const e = await env({ host: false });
    await act(() => { openMachineSheet({ machineId: "vps" }); });
    expect(byText(document, ".menu-item", "New space there")).toBeNull();
    void e;
  });
});
