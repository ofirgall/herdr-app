// @vitest-environment jsdom
/** The card strip of an open terminal (use-chats) and the header pager on the terminal screen. */
import { act } from "preact/test-utils";
import { useEffect, useState } from "preact/hooks";
import { parseRoute } from "../../src/ui/route";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDemoServices } from "../../src/demo";
import { TerminalScreen, type ViewFactory } from "../../src/ui/screens/Terminal";
import { useChats, type CardStrip } from "../../src/ui/use-chats";
import { $, $$, click, mount } from "./render";
import { agentRecord, makeServices, until } from "./setup";

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});
const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); history.replaceState(null, "", "#/"); });

const view: ViewFactory = () => ({ write: (_b, drawn) => setTimeout(drawn, 0), reset() {}, fit: () => ({ cols: 60, rows: 20 }), appCursor: false, paste() {}, dispose() {} });

describe("use-chats card strip", () => {
  it("the demo's running chats: a card's strip lists its running chats, matches the terminal's machine, and is null for others", async () => {
    localStorage.clear();
    const services = await createDemoServices();
    cleanup.push(() => services.hostData?.dispose(), () => services.machines.dispose());
    await until(() => services.machines.get("vps")?.state.status.kind === "connected", "vps connected", 6000);
    const seen: { machineId: string; address: string; strip: CardStrip | null }[] = [];
    const Probe = () => {
      const chats = useChats();
      seen.length = 0;
      for (const slot of chats.slots) for (const t of slot.terminals) seen.push({ machineId: slot.sessionId, address: t.address, strip: chats.strip(slot.sessionId, t.address) });
      seen.push({ machineId: "vps", address: "nope", strip: chats.strip("vps", "nope") });
      return null;
    };
    const m = await mount(services, <Probe />);
    cleanup.push(m.unmount);
    const withStrip = seen.filter((s) => s.strip);
    expect(withStrip.length).toBeGreaterThan(0);
    for (const s of withStrip) {
      expect(s.strip!.chats.some((c) => c.terminal === s.address)).toBe(true);
      expect(s.strip!.machineId).toBe(s.machineId);
    }
    // the strip is the same for every chat of one card
    const byCard = new Map<string, Set<string>>();
    for (const s of withStrip) (byCard.get(s.strip!.card.id) ?? byCard.set(s.strip!.card.id, new Set()).get(s.strip!.card.id)!).add(s.strip!.chats.map((c) => c.id).join(","));
    for (const v of byCard.values()) expect(v.size).toBe(1);
    expect(seen.at(-1)!.strip).toBeNull();
  }, 20000);
});

describe("pager on the terminal screen", () => {
  async function open(address: string, agents: [string, string][]) {
    const env = makeServices({ vps: { terminals: [...agents.map(([a, st]) => ({ ...agentRecord(a, st, { cwd: "/w/app" }), session: { agent: "claude", id: `s-${a}` } })), { address: "t9", state: "live", argv: ["bash"], title: "" }],
      setup: (peer) => peer.on("terminal.attach", () => ({ channel: 5, terminal: {}, automatic_input: true })) } });
    await until(() => env.services.machines.get("vps")!.state.status.kind === "connected", "connected");
    history.replaceState(null, "", `#/t/vps/${address}`);
    // the router's job: the screen follows the hash (a replace dispatches hashchange)
    const Routed = () => {
      const [r, setR] = useState(() => parseRoute(location.hash));
      useEffect(() => { const f = () => setR(parseRoute(location.hash)); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
      return r.name === "terminal" ? <TerminalScreen key={r.address} machineId={r.machineId} address={r.address} back={{ name: "agents" }} createView={view} visibility={env.visibility} /> : null;
    };
    const m = await mount(env.services, <Routed />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    return { ...env, ...m };
  }
  const pos = (root: HTMLElement) => $(root, "[data-testid=pager-pos]")?.textContent;
  const ev = (type: string, x: number, y = 100) => Object.assign(new Event(type, { bubbles: true }), { clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0 });

  it("shows the card, 'i of n' and dots; the arrows replace the route and wrap", async () => {
    const { root } = await open("t2", [["t1", "idle"], ["t2", "working"], ["t3", "idle"]]);
    await until(() => !!$(root, "[data-testid=card-pager]"), "pager");
    expect(pos(root)).toBe("2 of 3");
    expect($$(root, ".pg-dots i")).toHaveLength(3);
    expect($(root, ".pg-dots i.on")).toBe($$(root, ".pg-dots i")[1]);
    const before = history.length;
    await click($(root, "[data-testid=pager-next]"));
    expect(location.hash).toBe("#/t/vps/t3");
    await click($(root, "[data-testid=pager-next]"));
    expect(location.hash).toBe("#/t/vps/t1"); // wraps
    await click($(root, "[data-testid=pager-prev]"));
    expect(location.hash).toBe("#/t/vps/t3");
    expect(history.length).toBe(before); // replace: Back still returns to the list
  });

  it("a swipe on the header opens the next/previous chat; the content is not wired", async () => {
    const { root } = await open("t2", [["t1", "idle"], ["t2", "working"], ["t3", "idle"]]);
    await until(() => !!$(root, "[data-testid=card-pager]"), "pager");
    const swipe = async (dx: number) => { const head = $(root, ".term-head")!; await act(() => { head.dispatchEvent(ev("pointerdown", 200)); head.dispatchEvent(ev("pointermove", 200 + dx / 2)); head.dispatchEvent(ev("pointermove", 200 + dx)); head.dispatchEvent(ev("pointerup", 200 + dx)); }); };
    await swipe(-120);
    expect(location.hash).toBe("#/t/vps/t3");
    await swipe(120);
    expect(location.hash).toBe("#/t/vps/t2");
    await swipe(-20); // too short
    expect(location.hash).toBe("#/t/vps/t2");
    const body = $(root, ".term-body")!;
    await act(() => { body.dispatchEvent(ev("pointerdown", 200)); body.dispatchEvent(ev("pointermove", 120)); body.dispatchEvent(ev("pointermove", 60)); body.dispatchEvent(ev("pointerup", 60)); });
    expect(location.hash).toBe("#/t/vps/t2");
  });

  it("is hidden with one running chat, and on a shell", async () => {
    const one = await open("t1", [["t1", "idle"]]);
    await until(() => !!$(one.root, ".term-head"), "header");
    expect($(one.root, "[data-testid=card-pager]")).toBeNull();
    await one.unmount();
    const shell = await open("t9", [["t1", "idle"], ["t2", "idle"]]);
    await until(() => !!$(shell.root, ".term-head"), "header");
    expect($(shell.root, "[data-testid=card-pager]")).toBeNull();
  });
});
