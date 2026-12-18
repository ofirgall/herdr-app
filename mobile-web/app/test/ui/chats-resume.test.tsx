// @vitest-environment jsdom
/** Resume from the Chats tab: into the matching space or a new one, and the recreate-worktree choice sheet. */
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { App } from "../../src/ui/App";
import { closeAllSheets } from "../../src/ui/sheets";
import { chatsUi } from "../../src/ui/use-chats";
import { toasts } from "../../src/ui/toasts";
import { scriptedHost, type Route } from "./host-fake";
import { agentRecord, config, makeServices, until } from "./setup";

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});
const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); closeAllSheets(); toasts.value = []; history.replaceState(null, "", "#/"); chatsUi.value = { days: 14, more: {} }; });
// every card reveals all its closed chats (the screen starts with none)
const ALL = new Proxy({} as Record<string, number>, { get: () => 999 });
const $ = (r: ParentNode, s: string) => r.querySelector(s) as HTMLElement | null;
const $$ = (r: ParentNode, s: string) => [...r.querySelectorAll(s)] as HTMLElement[];
const text = (e: Element | null) => e?.textContent ?? "";
const click = (el: HTMLElement) => act(() => { el.click(); });

const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();
const fr = (id: string, title: string, dir: string, minAgo: number) => ({ id, machine: "vps", agent: "claude", title, directory: dir, timestamp: iso(minAgo), at: iso(minAgo), message_count: 4, account: "", terminal: null, resume_command: ["claude", "--resume", id] });
const GONE = "/home/me/code/.ez/api/sqlite-store";
const PLAN = { root: GONE, repo: "/home/me/code/api", name: "sqlite-store", layout: "ez", ez: true, registered: true, choices: [
  { id: "local", label: "Local branch sqlite-store", ref: "sqlite-store", branch: "sqlite-store" },
  { id: "remote", label: "origin/sqlite-store", ref: "origin/sqlite-store", branch: "sqlite-store" },
  { id: "new", label: "New branch from master", ref: "master", branch: "sqlite-store-2" },
  { id: "ref", label: "Another ref…", needsRef: true },
] };
const layout = { spaces: [{ id: "s-api", name: "api", folder: "/home/me/code/api", tabs: [] }] };

async function env(o: { resume?: Route; doc?: unknown } = {}) {
  const posts: any[] = [];
  const routes: Record<string, Route> = {
    "GET /api/chats/recent": () => ({ machine: "vps", days: 14, total: 3, lineage: "", at: Date.now(), repos: { "/home/me/code/api": "/home/me/code/api/.git" }, gone: [GONE], sessions: [
      fr("open-space", "in an open space", "/home/me/code/api", 30), fr("archived-one", "was archived", "/home/me/code/api", 40), fr("gone-wt", "sqlite spike", GONE, 50), fr("elsewhere", "no space for me", "/home/me/code/relay", 60) ] }),
    "GET /api/chats/worktree": () => ({ machine: "vps", id: "gone-wt", folder: GONE, gone: true, plan: PLAN }),
    "POST /api/actions/resume": (c) => { posts.push(c.body); return o.resume?.(c) ?? { machine: "vps", terminal: "t90", space: "s-new" }; },
  };
  const host = scriptedHost(routes);
  const store = { value: (o.doc ?? { v: 1, chats: { "claude:archived-one": { archived: 5 } } }) as any, version: 1, writes: [] as any[] };
  const s = makeServices({ vps: { terminals: [agentRecord("t1", "idle", { cwd: "/home/me/code/api" }), agentRecord("t2", "idle", { cwd: "/home/me/code/relay" })], doc: layout, setup: (p) => {
    p.on("doc.get", (q: any) => (q.name === "herdr.conversations" ? { value: store.value, version: store.version } : { value: layout, version: 1 }));
    p.on("doc.set", (q: any) => { store.value = q.value; store.version++; store.writes.push(q.value); return { version: store.version }; });
  } } }, {
    configs: [config("vps", { source: "host" as const, hostComputer: "mbp" })],
    extra: { hostData: true, api: host.api, pairing: host.pairing, hostDataOptions: { stream: { idleMs: 0 } } },
  });
  history.replaceState(null, "", "#/");
  chatsUi.value = { days: 14, more: ALL }; // closed chats sit behind "Show more"; these tests act on them
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => { render(<App services={s.services} createView={() => { throw new Error("no terminal"); }} />, root); });
  cleanup.push(() => act(() => { render(null, root); root.remove(); }), () => s.services.hostData?.dispose(), () => s.services.machines.dispose());
  await until(() => $$(root, "[data-testid=chat-row]").some((r) => text($(r, ".name")) === "sqlite spike"), "recent chats");
  await until(() => s.services.hostData!.state.value === "live", "host live");
  return { ...s, root, posts, store, host };
}
const open = (root: ParentNode, name: string) => click($$(root, "[data-testid=chat-row]").find((r) => text($(r, ".name")) === name)!);
const btn = (root: ParentNode, label: string) => $$(root, ".sheet .btn, .sheet .menu-item").find((b) => text(b).trim().startsWith(label))!;

describe("Resume", () => {
  it("into the open space of the chat's folder: the button names it, the host is asked once, the terminal opens, and the archive mark is cleared", async () => {
    const e = await env();
    await until(() => !!$$(e.root, "[data-testid=chat-card]").find((c) => text($(c, ".sname")) === "Archived"), "archived card");
    await click($($$(e.root, "[data-testid=chat-card]").find((c) => text($(c, ".sname")) === "Archived")!, "[data-testid=card-head]")!);
    await open(e.root, "was archived");
    expect(text(btn(e.root, "Resume"))).toBe("Resume in api");
    await click(btn(e.root, "Resume"));
    await until(() => location.hash.startsWith("#/t/"), "terminal route");
    expect(e.posts).toHaveLength(1);
    expect(e.posts[0]).toMatchObject({ machine: "vps", id: "archived-one" });
    expect(e.posts[0].worktree).toBeUndefined();
    expect(location.hash).toBe("#/t/vps/t90");
    await until(() => e.store.writes.length === 1, "archive cleared");
    expect(e.store.value.chats?.["claude:archived-one"]).toBeUndefined();
  });

  it("a chat with no open space for its folder says it opens in a new space", async () => {
    const e = await env();
    await open(e.root, "no space for me");
    expect(text(btn(e.root, "Resume"))).toBe("Resume in a new space");
    await click(btn(e.root, "Resume"));
    await until(() => e.posts.length === 1, "post");
    expect(e.posts[0]).toMatchObject({ machine: "vps", id: "elsewhere" });
  });
});

describe("Resume of a chat whose worktree is gone", () => {
  it("the sheet says it recreates the worktree first; Resume asks where the branch points, with the choices that exist", async () => {
    const e = await env();
    await open(e.root, "sqlite spike");
    expect(text(btn(e.root, "Resume"))).toContain("recreates the worktree first");
    expect(text($(e.root, ".sheet"))).toContain("asks where the branch points");
    await click(btn(e.root, "Resume"));
    await until(() => !!$(e.root, ".wt-choices"), "choices");
    expect($$(e.root, ".wt-choice").map((c) => text(c).replace(/\s+/g, " ").trim())).toEqual([
      "Local branch sqlite-store", "origin/sqlite-store", "New branch from master · as sqlite-store-2", "Another ref…"]);
    expect(e.posts).toEqual([]);
  });

  it("Create and resume with the remote branch recreates first, then opens the terminal", async () => {
    const e = await env();
    await open(e.root, "sqlite spike");
    await click(btn(e.root, "Resume"));
    await until(() => !!$(e.root, ".wt-choices"), "choices");
    await click($$(e.root, ".wt-choice input")[1]!);
    await click(btn(e.root, "Create and resume"));
    await until(() => e.posts.length === 1, "post");
    expect(e.posts[0]).toMatchObject({ machine: "vps", id: "gone-wt", worktree: "remote" });
    await until(() => location.hash === "#/t/vps/t90", "terminal route");
  });

  it("Another ref… needs a typed ref and sends it", async () => {
    const e = await env();
    await open(e.root, "sqlite spike");
    await click(btn(e.root, "Resume"));
    await until(() => !!$(e.root, ".wt-choices"), "choices");
    await click($$(e.root, ".wt-choice input")[3]!);
    expect((btn(e.root, "Create and resume") as HTMLButtonElement).disabled).toBe(true);
    const input = $(e.root, ".wt-ref") as HTMLInputElement;
    input.value = "v1.2";
    await act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(btn(e.root, "Create and resume"));
    await until(() => e.posts.length === 1, "post");
    expect(e.posts[0]).toMatchObject({ worktree: "ref", ref: "v1.2" });
  });

  it("Cancel creates and starts nothing", async () => {
    const e = await env();
    await open(e.root, "sqlite spike");
    await click(btn(e.root, "Resume"));
    await until(() => !!$(e.root, ".wt-choices"), "choices");
    await click(btn(e.root, "Cancel"));
    expect($(e.root, ".wt-choices")).toBeNull();
    expect(e.posts).toEqual([]);
    expect(location.hash).toBe("#/");
  });

  it("a failure from the host stays on the sheet with its words", async () => {
    const e = await env({ resume: () => [409, { error: "Could not recreate: already checked out" }] });
    await open(e.root, "sqlite spike");
    await click(btn(e.root, "Resume"));
    await until(() => !!$(e.root, ".wt-choices"), "choices");
    await click(btn(e.root, "Create and resume"));
    await until(() => !!$(e.root, ".sheet [role=alert]"), "error");
    expect(text($(e.root, ".sheet [role=alert]"))).toContain("already checked out");
    expect(location.hash).toBe("#/");
  });
});
