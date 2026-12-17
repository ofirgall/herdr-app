// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { CLOSE, DATA } from "../../src/core/frames";
import { TerminalScreen, type ViewFactory } from "../../src/ui/screens/Terminal";
import { $, $$, byText, click, mount } from "./render";
import { agentRecord, layoutDoc, makeServices, tick, until } from "./setup";
import { gitSource } from "../../src/ui/git";
import { closeAllSheets, sheets } from "../../src/ui/sheets";

const dec = new TextDecoder();

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});

const view: ViewFactory = () => ({
  write: (_b, drawn) => setTimeout(drawn, 0),
  reset() {},
  fit: () => ({ cols: 60, rows: 20 }),
  appCursor: false,
  paste() {},
  dispose() {},
});

let cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); });

async function open(state: string, address = "t1") {
  const env = makeServices({
    vps: {
      terminals: [agentRecord("t1", state, { turn: 1, seen: 1 }), { address: "t2", state: "live", argv: ["bash"], title: "" }],
      setup: (peer) => peer.on("terminal.attach", (p) => ({ channel: p.terminal === "t1" ? 5 : 6, terminal: {}, automatic_input: true })),
    },
  });
  await until(() => env.services.machines.get("vps")!.state.status.kind === "connected", "connected");
  const m = await mount(env.services, <TerminalScreen machineId="vps" address={address} back={{ name: "agents" }} createView={view} visibility={env.visibility} />);
  cleanup.push(m.unmount, () => env.services.machines.dispose());
  const peer = env.peers.get("vps")!;
  await until(() => !$(m.root, ".keybar button")?.hasAttribute("disabled"), "attached");
  const sent = (ch = 5) => peer.sent(ch, DATA).map((f) => dec.decode(f.payload));
  return { ...env, ...m, peer, sent };
}

describe("terminal screen", () => {
  it("shows quick replies in needs-you, each sending its text and Return", async () => {
    const { root, sent } = await open("blocked");
    const quick = $$(root, ".quick button").map((b) => b.textContent);
    expect(quick).toEqual(["y", "n", "continue"]);
    for (const b of $$(root, ".quick button")) await click(b);
    expect(sent()).toEqual(["y\r", "n\r", "continue\r"]);
    expect($(root, ".t1")?.textContent).toBe("api · claude");
    expect($(root, ".t2")?.textContent).toContain("vps/t1 · blocked");
  });

  it("has no quick replies outside needs-you", async () => {
    const { root } = await open("working");
    expect($(root, ".quick")).toBeNull();
  });

  it("shows ctrl latched and sends Ctrl-C from the bar", async () => {
    const { root, sent } = await open("working");
    await click($(root, '[data-key="ctrl"]'));
    expect($(root, '[data-key="ctrl"]')?.classList.contains("latched")).toBe(true);
    expect($(root, '[data-key="ctrl"]')?.getAttribute("aria-pressed")).toBe("true");
    await click($(root, '[data-key="ctrl"]'));
    expect($(root, '[data-key="ctrl"]')?.classList.contains("latched")).toBe(false);
    await click($(root, '[data-key="ctrl-c"]'));
    await click($(root, '[data-key="esc"]'));
    expect(sent()).toEqual(["\x03", "\x1b"]);
  });

  it("shows why it closed and disables the key bar and quick replies", async () => {
    const { root, peer } = await open("blocked");
    peer.close(5, { exit_code: 1 });
    await until(() => !!$(root, ".term-closed"), "closed note");
    expect($(root, ".term-closed")?.textContent).toBe("exited with code 1");
    expect($$(root, ".keybar button").every((b) => b.hasAttribute("disabled"))).toBe(true);
    expect($(root, ".quick")).toBeNull();
  });

  it("detaches when leaving the screen", async () => {
    const { peer, unmount } = await open("working");
    await unmount();
    expect(peer.sent(5, CLOSE)).toHaveLength(1);
  });

  it("detaches when the page is hidden and comes back when visible", async () => {
    const { peer, visibility, root } = await open("working");
    visibility.set(false);
    expect(peer.sent(5, CLOSE)).toHaveLength(1);
    await tick(10);
    expect($$(root, ".keybar button").every((b) => b.hasAttribute("disabled"))).toBe(true);
    visibility.set(true);
    await until(() => peer.calls.filter((c) => c.method === "terminal.attach").length === 2, "reattach");
  });

  it("opens plain terminals too, named by their program", async () => {
    const { root } = await open("working", "t2");
    expect($(root, ".t1")?.textContent).toBe("bash");
    expect(byText(root, "button", "Unpin")).toBeNull();
  });

  it("shows branch and PR #N on the second line; #N opens the PR sheet and ⋯ the agent sheet", async () => {
    gitSource.value = { agent: (a) => (a === "t1" ? { branch: "mobile-tree" } : null) };
    const prs = { polled_at: Date.now(), repos: { "acme/app": { error: null, merged: [], open: [{ number: 412, title: "Tree", branch: "mobile-tree", url: "u", ci: "none" }] } } };
    const env = makeServices({
      vps: {
        terminals: [agentRecord("t1", "working", { turn: 1, seen: 1 })],
        setup: (peer) => {
          peer.on("terminal.attach", () => ({ channel: 5, terminal: {}, automatic_input: true }));
          peer.on("doc.get", (p) => ((p as any).name === "herdr.pull-requests" ? { value: prs, version: 1 } : (p as any).name === "herdr-app" ? { value: layoutDoc, version: 1 } : { value: null, version: 0 }));
        },
      },
    });
    await until(() => env.services.machines.get("vps")!.state.prs !== undefined, "prs");
    const m = await mount(env.services, <TerminalScreen machineId="vps" address="t1" back={{ name: "agents" }} createView={view} visibility={env.visibility} />);
    cleanup.push(m.unmount, () => env.services.machines.dispose(), () => { gitSource.value = undefined; closeAllSheets(); });
    expect($(m.root, ".t2")?.textContent).toContain("mobile-tree");
    expect($(m.root, ".t2-pr")?.textContent).toBe("#412");
    await click($(m.root, ".t2-pr"));
    expect(sheets.value).toHaveLength(1);
    closeAllSheets();
    await click($(m.root, '[aria-label="Agent actions"]'));
    expect(sheets.value).toHaveLength(1);
  });
});
