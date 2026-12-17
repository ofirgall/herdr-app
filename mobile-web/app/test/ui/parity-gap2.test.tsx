// @vitest-environment jsdom
/** Parity gaps: tab names, PR Create workspace, branch tip sentence, non-Claude fork, terminal text size. */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { tabGroup, tabName } from "../../src/ui/sheets/parts";
import { FONT_DEFAULT, FONT_KEY, FONT_MAX, clampFont, storedFontSize } from "../../src/ui/xterm-view";
import { ForkSheet, NOT_CLAUDE } from "../../src/ui/sheets/ForkSheet";
import { PrSheet } from "../../src/ui/sheets/PrSheet";
import { TerminalScreen, type ViewFactory } from "../../src/ui/screens/Terminal";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { gitSource } from "../../src/ui/git";
import { toasts } from "../../src/ui/toasts";
import fixture from "../fixtures/pull-requests.json";
import { $, byText, click, mount } from "./render";
import { scriptedHost } from "./host-fake";
import { agentRecord, config, makeServices, until } from "./setup";

let cleanup: (() => unknown)[] = [];
beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});
beforeEach(() => { location.hash = "#/"; localStorage.clear(); });
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); closeAllSheets(); gitSource.value = undefined; toasts.value = []; });

const tabOf = (terminals: string[], name = "") => ({ id: "c", name, terminals });
const fakeSession = (terminals: any[], rows: any[] = []) => ({ state: { terminals, rows } }) as any;

describe("tab name and status", () => {
  it("hand name, else the live title, else the program, else Terminal", () => {
    const s = fakeSession([{ address: "t1", state: "live", title: "fix tests", argv: ["bash"] }, { address: "t2", state: "live", title: "", argv: ["htop"] }]);
    expect(tabName(s, tabOf(["t1"], "work"))).toBe("work");
    expect(tabName(s, tabOf(["t1"]))).toBe("fix tests");
    expect(tabName(s, tabOf(["t2"]))).toBe("htop");
    expect(tabName(s, tabOf([]))).toBe("Terminal");
  });
  it("the most urgent group, plain without an agent row, null without terminals", () => {
    const s = fakeSession([], [{ address: "a", group: "done" }, { address: "b", group: "needs-you" }]);
    expect(tabGroup(s, tabOf(["a", "b"]))).toBe("needs-you");
    expect(tabGroup(s, tabOf(["z"]))).toBe("plain");
    expect(tabGroup(s, tabOf([]))).toBeNull();
  });
});

describe("terminal text size", () => {
  it("is remembered per phone and kept within limits", () => {
    expect(storedFontSize()).toBe(FONT_DEFAULT);
    localStorage.setItem(FONT_KEY, "18");
    expect(storedFontSize()).toBe(18);
    localStorage.setItem(FONT_KEY, "999");
    expect(storedFontSize()).toBe(FONT_MAX);
    expect(clampFont(1)).toBeLessThan(FONT_DEFAULT);
  });

  async function openTerm() {
    let size = 13;
    const sizes: number[] = [];
    const view: ViewFactory = () => ({
      write: (_b, drawn) => setTimeout(drawn, 0), reset() {}, fit: () => ({ cols: 60, rows: 20 }), appCursor: false, paste() {}, dispose() {},
      get fontSize() { return size; }, setFontSize(px: number) { size = clampFont(px); sizes.push(size); return size; },
    });
    const env = makeServices({ vps: { terminals: [agentRecord("t1", "working", { turn: 1, seen: 1 })] } });
    await until(() => env.services.machines.get("vps")!.state.status.kind === "connected", "connected");
    const m = await mount(env.services, <TerminalScreen machineId="vps" address="t1" back={{ name: "agents" }} createView={view} visibility={env.visibility} />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    return { ...m, sizes };
  }

  it("A+ and A− change the size", async () => {
    const m = await openTerm();
    await click($(m.root, '[aria-label="Larger text"]'));
    await click($(m.root, '[aria-label="Larger text"]'));
    await click($(m.root, '[aria-label="Smaller text"]'));
    expect(m.sizes).toEqual([14, 15, 14]);
  });

  it("two fingers pinching scale it", async () => {
    const m = await openTerm();
    const body = $(m.root, ".term-body")!;
    const touch = (type: string, a: number, b: number) => {
      const e = new Event(type, { bubbles: true, cancelable: true }) as any;
      e.touches = [{ clientX: 0, clientY: 0 }, { clientX: a, clientY: b }];
      body.dispatchEvent(e);
    };
    touch("touchstart", 100, 0);
    touch("touchmove", 200, 0);
    expect(m.sizes.at(-1)).toBe(26);
  });
});

describe("fork on a non-Claude transcript", () => {
  it("toasts Not a Claude transcript and calls nothing", async () => {
    const host = scriptedHost({});
    const codex = { address: "t2", state: "live", title: "cx", status: { state: "idle", app: "codex" }, turn: 1, labels: { "claude.transcript": "/x/rollout.txt" } };
    const s = makeServices({ vps: { terminals: [codex] } }, {
      configs: [config("vps", { source: "host", hostComputer: "mbp" })],
      extra: { hostData: true, api: host.api, pairing: host.pairing, hostDataOptions: { stream: { idleMs: 0 } } },
    });
    cleanup.push(() => s.services.hostData?.dispose(), () => s.services.machines.dispose());
    await until(() => s.services.machines.get("vps")!.state.status.kind === "connected", "connected");
    const m = await mount(s.services, <ForkSheet ids={{ machineId: "vps", address: "t2" }} />);
    cleanup.push(m.unmount);
    await click(byText(m.root, "button", "Fork"));
    expect(toasts.value[0]).toMatchObject({ text: NOT_CLAUDE("/x/rollout.txt"), error: true });
    expect(host.calls.find((c) => c.path === "/api/actions/fork")).toBeUndefined();
  });
});

describe("PR sheet: Create workspace", () => {
  const layout = { spaces: [{ id: "s-app", name: "app", folder: "/home/me/code/app", tabs: [{ id: "c1", name: "a", root: { id: "p1", type: "block", content: { terminal: "t1" } } }] }] };
  async function open(o: { source?: boolean; actions?: string[] } = {}) {
    const host = scriptedHost({
      "GET /api/worktrees": () => ({ repo: { main: "/home/me/code/app", top: "/home/me/code/app" }, more: 0, worktrees: [] }),
      "GET /api/new-space/options": () => ({ tiles: [{ key: "terminal", name: "Terminal" }], cards: [], suggestedBranch: "wip-1", ez: true }),
    });
    const s = makeServices({ vps: { terminals: [agentRecord("t1", "idle", { turn: 1, seen: 1 })], setup: (peer) => {
      peer.on("doc.get", (p: any) => ({ value: p.on ? null : p.name === "herdr-app" ? layout : p.name === "herdr.pull-requests" ? { ...JSON.parse(JSON.stringify(fixture)), polled_at: Date.now() } : null, version: 1 }));
    } } }, {
      configs: [config("vps", { ...(o.source === false ? {} : { source: "host" as const }), hostComputer: "mbp" })],
      extra: { hostData: true, api: host.api, pairing: host.pairing, hostDataOptions: { stream: { idleMs: 0 } } },
    });
    cleanup.push(() => s.services.hostData?.dispose(), () => s.services.machines.dispose());
    await until(() => s.services.machines.get("vps")!.state.status.kind === "connected", "connected");
    await until(() => s.services.hostData!.state.value === "live", "host live");
    if (o.actions) s.services.hostData!.actions.value = o.actions;
    await until(() => !!s.services.machines.get("vps")!.state.prs, "prs");
    gitSource.value = { agent: () => null, space: (id) => (id === "s-app" ? { branch: "mobile-tree" } : null) };
    const m = await mount(s.services, <><PrSheet machineId="vps" repo="acme/app" number={412} /><Stack /></>);
    cleanup.push(m.unmount);
    return m;
  }
  function Stack() { return <>{sheets.value.at(-1)}</>; }

  it("opens New worktree with the PR's branch when the host makes spaces", async () => {
    const m = await open();
    await click($(m.root, ".pr-create"));
    expect(sheets.value.length).toBe(1);
    await until(() => !!$(m.root, 'input[aria-label="branch name"]'), "worktree sheet");
    expect(($(m.root, 'input[aria-label="branch name"]') as HTMLInputElement).value).toBe("mobile-tree");
  });

  it("is hidden when the host offers no new-space, or there is no host", async () => {
    const a = await open({ actions: ["agent"] });
    expect($(a.root, ".pr-create")).toBeNull();
    const b = await open({ source: false });
    expect($(b.root, ".pr-create")).toBeNull();
  });
});
