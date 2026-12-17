// @vitest-environment jsdom
/** The Chats tab's long-press actions and the conversation sheet: each action is one compare-and-set write of herdr.conversations. */
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { App } from "../../src/ui/App";
import { closeAllSheets } from "../../src/ui/sheets";
import { chatsUi } from "../../src/ui/use-chats";
import type { FakePeer } from "../core/helpers";
import { agentRecord, config, makeServices, until } from "./setup";

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});
const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); closeAllSheets(); history.replaceState(null, "", "#/"); chatsUi.value = { days: 14, more: {} }; });
const $ = (r: ParentNode, s: string) => r.querySelector(s) as HTMLElement | null;
const $$ = (r: ParentNode, s: string) => [...r.querySelectorAll(s)] as HTMLElement[];
const text = (e: Element | null) => e?.textContent ?? "";

const ses = (agent: string, id: string) => ({ session: { agent, id } });
const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();
const fr = (id: string, title: string, dir: string, minAgo: number, agent = "claude") => ({ id, agent, title, directory: dir, timestamp: iso(minAgo), message_count: 4, account: "", resume_command: [agent, "--resume", id] });

/** A herdr.conversations document in the fake core: doc.get / compare-and-set doc.set, every write recorded. */
function docStore(peer: FakePeer, initial: unknown) {
  const s = { value: initial as any, version: initial === null ? 0 : 1, writes: [] as any[], kills: [] as string[] };
  peer.on("doc.get", (p: any) => (p.name === "herdr.conversations" ? { value: s.value, version: s.version } : { value: null, version: 0 }));
  peer.on("doc.set", (p: any) => {
    if (p.version !== s.version) throw { rpc: { message: "stale", data: { kind: "conflict" } } };
    s.value = p.value; s.version++; s.writes.push(p);
    return { version: s.version };
  });
  peer.on("terminal.kill", (p: any) => { s.kills.push(p.terminal); return {}; });
  return s;
}

const terminals = [
  { ...agentRecord("t1", "blocked", { cwd: "/w/app" }), ...ses("claude", "a") },
  { ...agentRecord("t2", "idle", { cwd: "/w/app" }), ...ses("claude", "b") },
];
const sessions = [fr("a", "limits", "/w/app", 3), fr("b", "audit", "/w/app", 4), fr("c", "closed one", "/w/app", 120), fr("g", "gone tree", "/w/.ez/app/x", 200)];

async function mount(doc: unknown = { v: 1, groups: [{ id: "g-1", name: "Auth work" }] }) {
  history.replaceState(null, "", "#/");
  let store!: ReturnType<typeof docStore>;
  const s = makeServices({ vps: { terminals, setup: (p) => { store = docStore(p, doc); } } }, { configs: [config("vps")] });
  s.services.chats.patch("vps", { recent: { days: 14, at: Date.now(), repos: { "/w/app": "/w/app/.git" }, gone: ["/w/.ez/app/x"], lineage: "", sessions: sessions as any } });
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => { render(<App services={s.services} createView={() => { throw new Error("no terminal"); }} />, root); });
  cleanup.push(() => act(() => { render(null, root); root.remove(); }), () => s.services.machines.dispose());
  await until(() => $$(root, ".crow.running").length >= 2 && $$(root, "[data-testid=chat-row]").length >= 3, "rows");
  return { ...s, root, store: () => store };
}
const rowOf = (root: ParentNode, name: string) => $$(root, "[data-testid=chat-row]").find((r) => text($(r, ".name")) === name)!;
const longPress = (el: HTMLElement) => act(() => { el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
const item = (root: ParentNode, label: string) => $$(root, ".sheet .menu-item, .sheet .btn").find((b) => text(b).trim().startsWith(label))!;
const click = (el: HTMLElement) => act(() => { el.click(); });

describe("long-press actions", () => {
  it("opens Details, Open terminal, Pin, Rename, Move to group, Nest under, Archive for a running chat; Archive says it closes the pane", async () => {
    const e = await mount();
    await longPress(rowOf(e.root, "audit"));
    const labels = $$(e.root, ".sheet .menu-item").map((b) => text(b).trim());
    expect(labels).toEqual(["Details", "Open terminal", "Pin", "Rename", "Move to group", "Nest under", "Archive · closes its pane"]);
  });

  it("a closed chat has no Open terminal and Archive does not mention a pane", async () => {
    const e = await mount();
    await longPress(rowOf(e.root, "closed one"));
    const labels = $$(e.root, ".sheet .menu-item").map((b) => text(b).trim());
    expect(labels).not.toContain("Open terminal");
    expect(labels.at(-1)).toBe("Archive");
  });

  it("Pin writes the pin; the chat moves to the Pinned card", async () => {
    const e = await mount();
    await longPress(rowOf(e.root, "audit"));
    await click(item(e.root, "Pin"));
    await until(() => e.store().writes.length === 1, "write");
    expect(e.store().value.chats["claude:b"].pinned).toEqual(expect.any(Number));
    expect(e.store().writes[0].version).toBe(1);
    await until(() => text($$(e.root, "[data-testid=chat-card] .sname")[0]!) === "Pinned", "pinned card");
    expect($(e.root, ".sheet")).toBeNull();
  });

  it("Rename writes the title and the row shows it", async () => {
    const e = await mount();
    await longPress(rowOf(e.root, "closed one"));
    await click(item(e.root, "Rename"));
    const input = $(e.root, ".sheet input") as HTMLInputElement;
    input.value = "my name";
    await act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { ($(e.root, ".sheet form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await until(() => e.store().writes.length === 1, "write");
    expect(e.store().value.chats["claude:c"].title).toBe("my name");
    await until(() => !!rowOf(e.root, "my name"), "renamed row");
  });

  it("Move to group puts the chat in the user's group (a root, so no detach needed) and lists the groups", async () => {
    const e = await mount();
    await longPress(rowOf(e.root, "closed one"));
    await click(item(e.root, "Move to group"));
    expect($$(e.root, ".sheet .menu-item").map((b) => text(b).trim())).toEqual(["Auth work", "app (automatic)", "New group…"]);
    await click(item(e.root, "Auth work"));
    await until(() => e.store().writes.length === 1, "write");
    expect(e.store().value.chats["claude:c"].group).toBe("g-1");
  });

  it("New group… makes the group and moves the chat in one write", async () => {
    const e = await mount();
    await longPress(rowOf(e.root, "closed one"));
    await click(item(e.root, "Move to group"));
    await click(item(e.root, "New group"));
    const input = $(e.root, ".sheet input") as HTMLInputElement;
    input.value = "Fresh";
    await act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { ($(e.root, ".sheet form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await until(() => e.store().writes.length === 1, "write");
    const v = e.store().value;
    expect(v.groups.map((g: any) => g.name)).toEqual(["Auth work", "Fresh"]);
    expect(v.chats["claude:c"].group).toBe(v.groups[1].id);
  });

  it("Nest under lists the other chats (not itself) and nests; the chat is drawn under its parent", async () => {
    const e = await mount();
    await longPress(rowOf(e.root, "closed one"));
    await click(item(e.root, "Nest under"));
    const labels = $$(e.root, ".sheet .menu-item").map((b) => text(b).trim().replace(/ · .*/, ""));
    expect(labels).toEqual(expect.arrayContaining(["Nothing (top level)", "limits", "audit"]));
    expect(labels).not.toContain("closed one");
    await click(item(e.root, "limits"));
    await until(() => e.store().writes.length === 1, "write");
    expect(e.store().value.chats["claude:c"].parent).toBe("claude:a");
    await until(() => rowOf(e.root, "closed one").className.includes("depth-1"), "nested");
  });

  it("Archive of an idle running chat writes the mark, then closes its pane (terminal.kill)", async () => {
    const e = await mount();
    await longPress(rowOf(e.root, "audit"));
    await click(item(e.root, "Archive"));
    await until(() => e.store().kills.length === 1, "kill");
    expect(e.store().kills).toEqual(["t2"]);
    expect(e.store().value.chats["claude:b"].archived).toEqual(expect.any(Number));
    // the write came first
    expect(e.store().writes).toHaveLength(1);
  });

  it("Archive of a blocked chat asks first; Cancel changes nothing, confirming archives and closes", async () => {
    const e = await mount();
    await longPress(rowOf(e.root, "limits"));
    await click(item(e.root, "Archive"));
    expect($(e.root, "[role=alertdialog]")).not.toBeNull();
    expect(text($(e.root, "[role=alertdialog]"))).toContain("waiting for you");
    await click(item(e.root, "Cancel"));
    expect(e.store().writes).toHaveLength(0);
    expect(e.store().kills).toEqual([]);
    await click(item(e.root, "Archive"));
    await click(item(e.root, "Archive and close"));
    await until(() => e.store().kills.length === 1, "kill");
    expect(e.store().kills).toEqual(["t1"]);
    expect(e.store().value.chats["claude:a"].archived).toEqual(expect.any(Number));
  });

  it("archiving a closed chat only writes the mark (no pane to close); it then lists under Archived", async () => {
    const e = await mount();
    await longPress(rowOf(e.root, "closed one"));
    await click(item(e.root, "Archive"));
    await until(() => e.store().writes.length === 1, "write");
    expect(e.store().kills).toEqual([]);
    await until(() => !$$(e.root, "[data-testid=chat-row]").some((r) => text($(r, ".name")) === "closed one"), "left its group");
  });

  it("refuses a document from a newer Herdr with a message, writing nothing", async () => {
    const e = await mount({ v: 2, chats: {} });
    await longPress(rowOf(e.root, "closed one"));
    await click(item(e.root, "Pin"));
    await until(() => !!$(e.root, ".toast.error"), "toast");
    expect(text($(e.root, ".toast.error"))).toMatch(/newer Herdr/);
    expect(e.store().writes).toHaveLength(0);
  });
});

describe("conversation sheet", () => {
  it("a closed chat: facts, and a Resume button that names where it opens", async () => {
    const e = await mount();
    await click(rowOf(e.root, "closed one"));
    const sheet = $(e.root, ".sheet")!;
    expect(text($(sheet, "h2"))).toBe("closed one");
    for (const k of ["Status", "Group", "Machine", "Folder", "Agent"]) expect(text(sheet)).toContain(k);
    expect(text(sheet)).toContain("closed · ");
    expect(text(sheet)).toContain("vps");
    expect(text(sheet)).toContain("/w/app");
    expect(text($(sheet, ".btn.primary"))).toBe("Resume in a new space");
  });

  it("a running chat: the main button is Open", async () => {
    const e = await mount();
    await click(rowOf(e.root, "audit"));
    expect(text($(e.root, ".sheet .btn.primary"))).toBe("Open");
  });

  it("a closed chat whose folder is gone says so on the Resume button", async () => {
    const e = await mount();
    await click(rowOf(e.root, "gone tree"));
    expect(text($(e.root, ".sheet .btn.primary"))).toContain("recreates the worktree first");
    expect(text($(e.root, ".sheet"))).toContain("asks where the branch points");
  });
});
