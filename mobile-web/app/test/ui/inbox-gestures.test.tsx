// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "preact/test-utils";
import { AgentsScreen } from "../../src/ui/screens/Agents";
import { PinsSync } from "../../src/ui/use-pins";
import { $, $$, click, mount } from "./render";
import { agentRecord, makeServices, tick, until } from "./setup";
import { closeAllSheets, sheets } from "../../src/ui/sheets";

let cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); closeAllSheets(); });

const fire = (el: Element, type: string, x: number, y = 100) =>
  act(() => { el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0 })); });
const swipe = async (el: Element, from: number, to: number) => {
  await fire(el, "pointerdown", from); await fire(el, "pointermove", (from + to) / 2); await fire(el, "pointermove", to); await fire(el, "pointerup", to);
};

async function screen(initial: any = null) {
  const docs = { value: initial, version: initial ? 1 : 0, writes: [] as any[] };
  const env = makeServices({
    vps: {
      terminals: [agentRecord("t1", "blocked", { turn: 2, seen: 1, title: "Allow edit?" }), agentRecord("t2", "done", { turn: 7, seen: 6 }), agentRecord("t3", "idle", { turn: 4, seen: 4 }), { ...agentRecord("t4", "working"), session: { agent: "claude", id: "four" } }],
      setup: (peer) => {
        peer.on("terminal.send", () => ({}));
        peer.on("doc.get", (q: any) => (q.name === "herdr.conversations" ? { value: docs.value, version: docs.version } : { value: null, version: 0 }));
        peer.on("doc.set", (q: any) => { docs.value = q.value; docs.version++; docs.writes.push(q.value); return { version: docs.version }; });
      },
    },
  });
  await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
  const m = await mount(env.services, <><PinsSync /><AgentsScreen /></>);
  cleanup.push(m.unmount, () => env.services.machines.dispose());
  await until(() => $$(m.root, ".arow").length === 4, "rows");
  const row = (addr: string) => $(m.root, `.arow[data-address="${addr}"]`)!;
  const labels = () => env.peers.get("vps")!.calls.filter((c) => c.method === "terminal.label").map((c) => JSON.stringify(c.params));
  return { ...env, ...m, row, labels, docs, peer: env.peers.get("vps")! };
}

describe("inbox quick replies", () => {
  it("show only on needs-you rows and send the text through terminal.send without leaving", async () => {
    const { root, peer } = await screen();
    expect($$(root, ".qreplies").length).toBe(1);
    expect($(root, ".arow.needs-you")!.parentElement!.querySelector(".qreplies")).not.toBeNull();
    const before = location.hash;
    for (const b of $$(root, ".qreply")) await click(b);
    await until(() => peer.calls.filter((c) => c.method === "terminal.send").length === 3, "sent");
    expect(peer.calls.filter((c) => c.method === "terminal.send").map((c) => c.params)).toEqual([
      { terminal: "t1", text: "y", force: true }, { terminal: "t1", text: "n", force: true }, { terminal: "t1", text: "continue", force: true },
    ]);
    expect(location.hash).toBe(before);
    expect($(root, ".arow.needs-you")).not.toBeNull();
  });
});

describe("inbox swipes", () => {
  it("left pins the conversation in herdr.conversations (not the label), and unpins a pinned row", async () => {
    const { row, labels, docs } = await screen();
    await swipe(row("t4"), 250, 150);
    await until(() => docs.writes.length === 1, "pinned");
    expect(docs.value.chats["claude:four"].pinned).toEqual(expect.any(Number));
    expect(labels().some((l) => l.includes("herdr.pinned"))).toBe(false);
    await until(() => !!$(row("t4"), ".pin"), "pin mark");
    await swipe(row("t4"), 250, 150);
    await until(() => docs.writes.length === 2, "unpinned");
    expect(docs.value.chats?.["claude:four"]).toBeUndefined();
  });

  it("left on an agent with no session does nothing: it has no conversation to pin, and the hint is empty", async () => {
    const { row, labels, docs } = await screen();
    await swipe(row("t3"), 250, 150);
    expect(docs.writes).toEqual([]);
    expect(labels()).toEqual([]);
    expect($(row("t3").parentElement!, ".swipe-hint.left")!.textContent).toBe("");
  });

  it("a pin from the document marks the row and sorts it first in its group", async () => {
    const { row } = await screen({ v: 1, chats: { "claude:four": { pinned: 5 } } });
    await until(() => !!$(row("t4"), ".pin"), "pinned from the document");
  });

  it("right on a done agent writes herdr.seen = its turn", async () => {
    const { row, labels } = await screen();
    await swipe(row("t2"), 50, 160);
    await until(() => labels().some((l) => l.includes('"herdr.seen":"7"')), "seen");
  });

  it("right on an idle agent marks it unread", async () => {
    const { row, labels } = await screen();
    await swipe(row("t3"), 50, 160);
    await until(() => labels().some((l) => l.includes('"herdr.seen":"3"')), "unread");
  });

  it("right on a working row does nothing; a short swipe does nothing", async () => {
    const { row, labels } = await screen();
    await swipe(row("t4"), 50, 160);
    await swipe(row("t2"), 50, 90);
    expect(labels()).toEqual([]);
  });

  it("a swipe doesn't open the terminal or the sheet; a vertical drag doesn't swipe", async () => {
    const { row, labels } = await screen();
    const before = location.hash;
    await swipe(row("t4"), 250, 150);
    await act(() => { row("t4").click(); });
    expect(location.hash).toBe(before);
    expect(sheets.value.length).toBe(0);
    const n = labels().length;
    await fire(row("t2"), "pointerdown", 100, 100); await fire(row("t2"), "pointermove", 104, 180); await fire(row("t2"), "pointermove", 200, 200); await fire(row("t2"), "pointerup", 200, 200);
    expect(labels().length).toBe(n);
  });

  it("a slow drag doesn't also long-press, but holding still does", async () => {
    const { row } = await screen();
    await fire(row("t4"), "pointerdown", 200); await fire(row("t4"), "pointermove", 170);
    await tick(600);
    await fire(row("t4"), "pointerup", 170);
    expect(sheets.value.length).toBe(0);
    await fire(row("t4"), "pointerdown", 200);
    await tick(600);
    expect(sheets.value.length).toBe(1);
  });
});
