// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "preact/test-utils";
import { gitSource } from "../../src/ui/git";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { openAgentSheet, recordFields } from "../../src/ui/sheets/AgentSheet";
import { $, $$, byText, click, mount } from "./render";
import { agentRecord, layoutDoc, makeServices, until } from "./setup";

let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); closeAllSheets(); gitSource.value = undefined; });

function Host() { const st = sheets.value; return st.length ? <>{st[st.length - 1]}</> : null; }

async function open(state: string, extra: Record<string, unknown> = {}, from?: "inbox", more?: (p: any) => void) {
  const env = makeServices({
    vps: {
      terminals: [
        { ...agentRecord("t1", state, { turn: 2, seen: 1 }), labels: { "herdr.seen": "1", "codediff.left": "5", "codediff.total": "8", "herdr.link.preview": "http://localhost:3000/", "herdr.watch": "1" }, ...extra },
        { address: "t2", state: "live", argv: ["bash"], title: "" },
      ],
      setup: (peer) => {
        peer.on("doc.get", (p) => ((p as any).name === "herdr-app" ? { value: layoutDoc, version: 1 } : { value: null, version: 0 }));
        peer.on("terminal.send", () => ({}));
        peer.on("terminal.kill", () => ({}));
        more?.(peer);
      },
    },
  });
  await until(() => env.services.machines.get("vps")!.state.status.kind === "connected", "connected");
  const m = await mount(env.services, <Host />);
  cleanup.push(m.unmount, () => env.services.machines.dispose());
  await act(() => { openAgentSheet({ machineId: "vps", address: "t1", ...(from ? { from } : {}) }); });
  return { ...env, ...m, peer: env.peers.get("vps")! };
}
const more = (root: HTMLElement) => click(byText(root, "button", "More"));
const labelCall = (peer: { calls: { method: string; params: unknown }[] }, key: string, value: string) =>
  peer.calls.some((c) => c.method === "terminal.label" && (c.params as any).labels[key] === value);

describe("agent sheet (reduced)", () => {
  it("shows title, status, folder, where, review, links and watching, with the reason there is no host", async () => {
    gitSource.value = { agent: () => ({ branch: "mobile-tree" }) };
    const { root } = await open("working");
    expect($(root, ".as-title")?.textContent).toContain("claude · api");
    expect($(root, ".as-why")?.textContent).toContain("needs your computer's Herdr host");
    expect($(root, ".as-pill")?.textContent).toMatch(/^working/);
    const text = root.textContent ?? "";
    expect(text).toContain("mobile-tree");
    expect(text).toContain("~/code/api");
    expect($(root, ".as-where")?.textContent).toContain("vps · api · work");
    expect(text).toContain("5 of 8 files left to review");
    expect($(root, ".as-links a")?.getAttribute("href")).toBe("http://localhost:3000/");
    expect(text).toContain("Watching a command");
  });

  it("Open goes to the terminal", async () => {
    const { root } = await open("working");
    await click(byText(root, "button", "Open"));
    expect(location.hash).toBe("#/t/vps/t1");
    expect($(root, ".sheet")).toBeNull();
  });

  it("while needs-you offers y / n / continue, which type into the terminal and close the sheet", async () => {
    const { root, peer } = await open("blocked");
    expect($$(root, ".as-actions button").map((b) => b.textContent?.trim())).toEqual(["Open", "y", "n", "continue", "More"]);
    await click(byText(root, "button", "y"));
    await until(() => peer.calls.some((c) => c.method === "terminal.send"), "input");
    expect(peer.calls.filter((c) => c.method === "terminal.send").map((c) => c.params)).toEqual([{ terminal: "t1", text: "y", force: true }]);
    expect(peer.calls.some((c) => c.method === "terminal.attach")).toBe(false);
    await until(() => !$(root, ".sheet"), "sheet closed");
  });

  it("has no replies outside needs-you", async () => {
    const { root } = await open("working");
    expect(byText(root, "button", "continue")).toBeNull();
  });

  it("an agent with no session has no Pin (nothing to pin in herdr.conversations)", async () => {
    const { root } = await open("working");
    expect(byText(root, "button", "Pin")).toBeNull();
  });

  it("Pin writes the pin to herdr.conversations, not the herdr.pinned label; the button then says Unpin", async () => {
    const store = { value: null as any, version: 0, writes: [] as any[] };
    const { root, peer } = await open("working", { session: { agent: "claude", id: "abc" } }, undefined, (p) => {
      p.on("doc.get", (q: any) => (q.name === "herdr.conversations" ? { value: store.value, version: store.version } : q.name === "herdr-app" ? { value: layoutDoc, version: 1 } : { value: null, version: 0 }));
      p.on("doc.set", (q: any) => { store.value = q.value; store.version++; store.writes.push(q.value); return { version: store.version }; });
    });
    await click(byText(root, "button", "Pin"));
    await until(() => store.writes.length === 1, "pin written");
    expect(store.value.chats["claude:abc"].pinned).toEqual(expect.any(Number));
    expect(labelCall(peer, "herdr.pinned", "1")).toBe(false);
    await until(() => !!byText(root, "button", "Unpin"), "Unpin");
  });

  it("Mark seen writes herdr.seen = turn for a done agent", async () => {
    const { root, peer } = await open("idle");
    await more(root);
    await click(byText(root, "button", "Mark seen"));
    await until(() => labelCall(peer, "herdr.seen", "2"), "seen");
  });

  it("Mark unread lowers herdr.seen for a seen agent", async () => {
    const { root, peer } = await open("idle", { labels: { "herdr.seen": "2" } });
    await more(root);
    await click(byText(root, "button", "Mark unread"));
    await until(() => labelCall(peer, "herdr.seen", "1"), "unread");
  });

  it("Copy terminal id copies it, and Show in Spaces is absent outside the Inbox and Search", async () => {
    const { root, clipboard } = await open("working");
    await more(root);
    expect(byText(root, "button", "Show in Spaces")).toBeNull();
    await click(byText(root, "button", "Copy terminal id"));
    expect(clipboard.writeText).toHaveBeenCalledWith("t1");
  });

  it("Show in Spaces from the Inbox goes to the space", async () => {
    const { root } = await open("working", {}, "inbox");
    await more(root);
    await click(byText(root, "button", "Show in Spaces"));
    expect(location.hash).toBe("#/space/vps/s-api");
  });

  it("Details lists the raw fields and Copy all copies them", async () => {
    const { root, clipboard } = await open("working");
    await more(root);
    await click(byText(root, "button", "Details"));
    expect($$(root, ".as-details dt").map((e) => e.textContent)).toContain("labels.codediff.left");
    await click(byText(root, "button", "Copy all"));
    expect(clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("address: t1"));
    expect(recordFields({ address: "x", labels: { a: "1" } })).toEqual([["address", "x"], ["labels.a", "1"]]);
  });

  it("Close pane asks first, then kills the terminal", async () => {
    const { root, peer } = await open("working");
    await more(root);
    await click(byText(root, "button", "Close pane…"));
    expect($(root, "h2")?.textContent).toBe("Close claude · api?");
    expect(root.textContent).toContain("Its program is stopped.");
    expect(peer.calls.some((c) => c.method === "terminal.kill")).toBe(false);
    await click(byText(root, "button", "Close pane"));
    await until(() => peer.calls.some((c) => c.method === "terminal.kill" && (c.params as any).terminal === "t1"), "kill");
    expect($(root, ".sheet")).toBeNull();
  });

  it("offers no layout, fork or watch actions without a host", async () => {
    const { root } = await open("working");
    await more(root);
    const all = root.textContent ?? "";
    for (const w of ["Rename", "Move to", "Send back", "Fork", "Notify when"]) expect(all).not.toContain(w);
  });

  it("a plain shell gets the sheet without status or pin", async () => {
    const env = await open("working");
    await act(() => { closeAllSheets(); openAgentSheet({ machineId: "vps", address: "t2" }); });
    expect($(env.root, ".as-title")?.textContent).toContain("bash");
    expect($(env.root, ".as-pill")).toBeNull();
    expect(byText(env.root, "button", "Pin")).toBeNull();
  });
});
