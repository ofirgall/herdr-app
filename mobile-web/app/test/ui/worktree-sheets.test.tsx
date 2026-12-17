// @vitest-environment jsdom
/** New, Open and Remove worktree (tasks 10.7 to 10.9): the space sheet's entries, the flows, errors, and Remove hidden unless the host offers it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { gitSource } from "../../src/ui/git";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { NewWorktreeSheet, EZ_TEXT, GIT_TEXT } from "../../src/ui/sheets/NewWorktreeSheet";
import { OpenWorktreeSheet } from "../../src/ui/sheets/OpenWorktreeSheet";
import { HOLD_MS, RemoveWorktreeSheet, blockedReason, type RemoveBackend, type RemoveCheck } from "../../src/ui/sheets/RemoveWorktreeSheet";
import { SpaceSheet } from "../../src/ui/sheets/SpaceSheet";
import { toasts } from "../../src/ui/toasts";
import { $, $$, byText, click, mount, typeInto } from "./render";
import { scriptedHost, type Route } from "./host-fake";
import { config, makeServices, until } from "./setup";

let cleanup: (() => unknown)[] = [];
beforeEach(() => { location.hash = "#/"; });
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); closeAllSheets(); gitSource.value = undefined; toasts.value = []; vi.useRealTimers(); });

const term = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });
const layout = { spaces: [
  { id: "s-api", name: "api", folder: "/home/me/code/api", tabs: [{ id: "c1", name: "agent", root: term("p1", "t1") }] },
  { id: "s-wt", name: "api-fix", folder: "/home/me/code/api-fix", tabs: [{ id: "d1", name: "work", root: term("p3", "t3") }] },
] };
const meta = { v: 1, groups: [], spaces: { "s-wt": { parent: "s-api" } } };
const git = { branch: "main", repo: "api", linked: false, ahead: 0, behind: 0 };

const WT = { repo: { main: "/home/me/code/api", top: "/home/me/code/api" }, more: 0, worktrees: [
  { path: "/home/me/code/api", branch: "main", main: true, locked: false, lastCommitAt: null, space: "s-api" },
  { path: "/home/me/worktrees/api/fix-b", branch: "fix-b", main: false, locked: false, lastCommitAt: Date.now() - 3 * 3600_000, space: null },
  { path: "/home/me/worktrees/api/detached", branch: null, main: false, locked: false, lastCommitAt: null, space: null },
] };
const OPTIONS = { tiles: [{ key: "claude", name: "Claude", tag: "default" }, { key: "terminal", name: "Terminal" }], cards: [], suggestedBranch: "wip-1", ez: true };

async function env(routes: Record<string, Route> = {}, o: { actions?: string[] } = {}) {
  const host = scriptedHost({ "GET /api/worktrees": () => WT, "GET /api/new-space/options": () => OPTIONS, ...routes });
  const s = makeServices({ vps: { doc: undefined, setup: (peer) => {
    peer.on("doc.get", (p: any) => ({ value: p.on ? null : p.name === "herdr-app" ? layout : p.name === "herdr.space-meta" ? meta : null, version: 1 }));
  } } }, {
    configs: [config("vps", { source: "host", hostComputer: "mbp" })],
    extra: { hostData: true, api: host.api, pairing: host.pairing, hostDataOptions: { stream: { idleMs: 0 } } },
  });
  cleanup.push(() => s.services.hostData?.dispose(), () => s.services.machines.dispose());
  await until(() => s.services.machines.get("vps")!.state.status.kind === "connected", "connected");
  await until(() => s.services.hostData!.state.value === "live", "host live");
  if (o.actions) s.services.hostData!.actions.value = o.actions;
  gitSource.value = { space: () => git };
  return { ...s, host };
}
async function show(e: Awaited<ReturnType<typeof env>>, ui: preact.ComponentChildren) {
  const m = await mount(e.services, ui);
  cleanup.push(m.unmount);
  return m.root;
}
const ids = { machineId: "vps", spaceId: "s-api" };

describe("space sheet entries", () => {
  it("New and Open worktree appear with the host; Remove worktree does not (the host lists no such action)", async () => {
    const e = await env();
    const root = await show(e, <SpaceSheet machineId="vps" spaceId="s-wt" />);
    expect(byText(root, "button", "New worktree")).not.toBeNull();
    expect(byText(root, "button", "Open worktree")).not.toBeNull();
    expect(byText(root, "button", "Remove worktree")).toBeNull();
  });

  it("Remove worktree appears for a worktree space when the host lists worktree-remove, not for a main checkout", async () => {
    const e = await env({}, { actions: ["new-space", "agent", "fork", "worktree-remove"] });
    const wt = await show(e, <SpaceSheet machineId="vps" spaceId="s-wt" />);
    expect(byText(wt, "button", "Remove worktree")).not.toBeNull();
    const main = await show(e, <SpaceSheet machineId="vps" spaceId="s-api" />);
    expect(byText(main, "button", "Remove worktree")).toBeNull();
  });

  it("no host: neither entry", async () => {
    const s = makeServices({ vps: { doc: layout } }, { configs: [config("vps")] });
    cleanup.push(() => s.services.machines.dispose());
    await until(() => s.services.machines.get("vps")!.state.status.kind === "connected", "connected");
    const root = await show({ ...s, host: undefined as never }, <SpaceSheet machineId="vps" spaceId="s-api" />);
    expect(byText(root, "button", "New worktree")).toBeNull();
    expect(byText(root, "button", "Open worktree")).toBeNull();
  });

  it("New agent goes to the prefilled screen", async () => {
    const e = await env();
    const root = await show(e, <SpaceSheet machineId="vps" spaceId="s-api" />);
    await click(byText(root, "button", "New agent"));
    expect(location.hash).toBe("#/new?machine=vps&space=s-api");
  });
});

describe("new worktree", () => {
  it("explains with ez wording, asks for a branch, creates with the parent and shows the creating toast", async () => {
    const e = await env({ "POST /api/actions/new-space": () => ({ creating: "c1", space: "x" }) });
    const root = await show(e, <NewWorktreeSheet ids={ids} />);
    await until(() => !!$(root, "form"), "form");
    expect(root.querySelector("h2")!.textContent).toBe("New worktree of api");
    expect($(root, "[data-testid=wt-explain]")!.textContent).toBe(EZ_TEXT);
    await click(byText(root, "button", "Create"));
    expect($(root, ".error")!.textContent).toBe("Type a branch name.");
    await typeInto($(root, "input"), "fix-c");
    await click(byText(root, "button", "Create"));
    await until(() => location.hash === "#/spaces", "spaces");
    const post = e.host.calls.find((c) => c.path === "/api/actions/new-space")!;
    expect(post.body).toMatchObject({ folder: "/home/me/code/api", tile: "claude", branch: "fix-c", parent: "s-api" });
    expect(toasts.value[0]!.text).toBe("Creating fix-c · Its space opens when the worktree is ready.");
  });

  it("git wording when ez is not there", async () => {
    const e = await env({ "GET /api/new-space/options": () => ({ ...OPTIONS, ez: false }) });
    const root = await show(e, <NewWorktreeSheet ids={ids} />);
    await until(() => !!$(root, "form"), "form");
    expect($(root, "[data-testid=wt-explain]")!.textContent).toBe(GIT_TEXT);
  });

  it("a branch with a space open opens that space and says so", async () => {
    const e = await env({ "POST /api/actions/new-space": () => ({ focus: "s-wt" }) });
    const root = await show(e, <NewWorktreeSheet ids={ids} />);
    await until(() => !!$(root, "form"), "form");
    await typeInto($(root, "input"), "api-fix");
    await click(byText(root, "button", "Create"));
    await until(() => location.hash === "#/space/vps/s-wt", "space");
    expect(toasts.value[0]!.text).toBe("api-fix already has a space");
  });

  it("an error shows the host's last line and keeps the branch", async () => {
    const e = await env({ "POST /api/actions/new-space": () => [400, { error: "'x y' is not a valid branch name: no spaces." }] });
    const root = await show(e, <NewWorktreeSheet ids={ids} />);
    await until(() => !!$(root, "form"), "form");
    await typeInto($(root, "input"), "x y");
    await click(byText(root, "button", "Create"));
    await until(() => !!$(root, ".error[role=alert]"), "error");
    expect($(root, ".error")!.textContent).toBe("'x y' is not a valid branch name: no spaces.");
    expect(($(root, "input") as HTMLInputElement).value).toBe("x y");
  });

  it("not in git", async () => {
    const e = await env({ "GET /api/worktrees": () => ({ repo: null, worktrees: [], more: 0 }) });
    const root = await show(e, <NewWorktreeSheet ids={ids} />);
    await until(() => /not in a git repository/.test(root.textContent ?? ""), "no git");
    expect($(root, "form")).toBeNull();
  });
});

describe("open worktree", () => {
  it("lists checkouts with their marks, filters, and says when nothing matches", async () => {
    const e = await env();
    const root = await show(e, <OpenWorktreeSheet ids={ids} />);
    await until(() => $$(root, ".wt-row").length === 3, "rows");
    expect(root.querySelector("h2")!.textContent).toBe("Open worktree of api · 3 checkouts");
    const rows = $$(root, ".wt-row").map((r) => r.textContent);
    expect(rows[0]).toContain("main checkout");
    expect(rows[0]).toContain("open");
    expect(rows[1]).toContain("fix-b");
    expect(rows[1]).toMatch(/\dh/);
    expect(rows[1]).toContain("~/worktrees/api/fix-b");
    expect(rows[2]).toContain("detached");
    await typeInto($(root, "input"), "fix");
    expect($$(root, ".wt-row")).toHaveLength(1);
    await typeInto($(root, "input"), "zzz");
    expect(root.textContent).toContain("No matching worktrees.");
  });

  it("a checkout with a space goes there; one without asks the host to make a space and opens its terminal", async () => {
    const e = await env({ "POST /api/actions/new-space": () => ({ terminal: "t60", space: "s-new" }) });
    const root = await show(e, <OpenWorktreeSheet ids={ids} />);
    await until(() => $$(root, ".wt-row").length === 3, "rows");
    await click($$(root, ".wt-row")[0]!);
    expect(location.hash).toBe("#/space/vps/s-api");
    location.hash = "#/";
    await click($$(root, ".wt-row")[1]!);
    await until(() => location.hash === "#/t/vps/t60", "terminal");
    expect(e.host.calls.find((c) => c.path === "/api/actions/new-space")!.body).toMatchObject({ folder: "/home/me/worktrees/api/fix-b", tile: "claude" });
  });

  it("not in git, and an older host", async () => {
    const a = await env({ "GET /api/worktrees": () => ({ repo: null, worktrees: [], more: 0 }) });
    const r1 = await show(a, <OpenWorktreeSheet ids={ids} />);
    await until(() => /is not in a git repository/.test(r1.textContent ?? ""), "no git");
    const b = await env({ "GET /api/worktrees": () => [404, { error: "not found" }] });
    const r2 = await show(b, <OpenWorktreeSheet ids={ids} />);
    await until(() => /newer Herdr host/.test(r2.textContent ?? ""), "old host");
  });
});

describe("remove worktree", () => {
  const info = (o: Partial<RemoveCheck> = {}): RemoveCheck => ({ name: "api-fix", path: "/home/me/worktrees/api/api-fix", ...o });
  const backend = (c: RemoveCheck, remove: RemoveBackend["remove"] = async () => ({ ok: true })): RemoveBackend & { remove: ReturnType<typeof vi.fn> } =>
    ({ check: async () => c, remove: vi.fn(remove) });
  const open = async (b: RemoveBackend) => {
    const e = await env();
    const root = await show(e, <RemoveWorktreeSheet ids={{ machineId: "vps", spaceId: "s-wt" }} backend={b} />);
    await until(() => !/Looking/.test(root.textContent ?? ""), "checked");
    return root;
  };

  it("a clean worktree: the desktop's sentence and a plain Remove button", async () => {
    const b = backend(info());
    const root = await open(b);
    expect(root.querySelector("h2")!.textContent).toBe("Remove worktree api-fix?");
    expect(root.textContent).toContain("Closes the space and deletes ~/worktrees/api/api-fix. The branch stays.");
    await click(byText(root, "button", "Remove worktree"));
    expect(b.remove).toHaveBeenCalledWith({ machineId: "vps", spaceId: "s-wt" }, { force: false });
  });

  it("with uncommitted changes: a pink warning and a 0.8 s hold", async () => {
    const b = backend(info({ dirty: true, unpushed: ["lib"] }));
    const root = await open(b);
    expect($$(root, "[data-testid=wt-warning]").map((w) => w.textContent)).toEqual([
      "It has uncommitted changes: they will be lost.",
      "Submodule lib has commits that aren't pushed anywhere: they will be lost.",
    ]);
    vi.useFakeTimers();
    const hold = byText(root, "button", "Hold to remove")!;
    await act(() => { hold.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    await act(() => { vi.advanceTimersByTime(HOLD_MS - 100); });
    await act(() => { hold.dispatchEvent(new Event("pointerup", { bubbles: true })); });
    await act(() => { vi.advanceTimersByTime(500); });
    expect(b.remove).not.toHaveBeenCalled(); // released early
    await act(() => { hold.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    await act(() => { vi.advanceTimersByTime(HOLD_MS + 10); });
    expect(b.remove).toHaveBeenCalledTimes(1);
  });

  it("blocking states replace the button with the reason", async () => {
    expect(blockedReason(info({ main: true }))).toBe("This is the repository's main checkout, not a worktree.");
    expect(blockedReason(info({ locked: "on a usb stick" }))).toBe("This worktree is locked: on a usb stick");
    expect(blockedReason(info({ children: ["a", "b"] }))).toBe("ez session api-fix has child sessions (a, b). Delete those first.");
    const root = await open(backend(info({ main: true })));
    expect($(root, "[data-testid=wt-blocked]")!.textContent).toBe("This is the repository's main checkout, not a worktree.");
    expect(byText(root, "button", "Remove worktree")).toBeNull();
    expect(byText(root, "button", "Hold to remove")).toBeNull();
  });

  it("changed since opened offers Remove anyway; terminals not stopped offers Check again", async () => {
    const b = backend(info(), async (_i, o) => (o.force ? { ok: true } : { ok: false, kind: "changed", message: "It changed since this opened." }));
    const root = await open(b);
    await click(byText(root, "button", "Remove worktree"));
    await until(() => !!byText(root, "button", "Remove anyway"), "anyway");
    await click(byText(root, "button", "Remove anyway"));
    expect(b.remove).toHaveBeenLastCalledWith({ machineId: "vps", spaceId: "s-wt" }, { force: true });

    const t = backend(info(), async () => ({ ok: false, kind: "terminals", message: "The space's terminals haven't stopped yet." }));
    const r2 = await open(t);
    await click(byText(r2, "button", "Remove worktree"));
    await until(() => !!byText(r2, "button", "Check again"), "check again");
    expect(r2.textContent).toContain("The space's terminals haven't stopped yet.");
  });

  it("without a registered backend it says the host cannot remove", async () => {
    const e = await env();
    const root = await show(e, <RemoveWorktreeSheet ids={{ machineId: "vps", spaceId: "s-wt" }} />);
    expect(root.textContent).toContain("can't remove worktrees");
  });
});

void sheets;
