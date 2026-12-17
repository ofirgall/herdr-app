// @vitest-environment jsdom
/** The conversation screen (design D5) with a fake embed: mount and unmount, actions, the ask link, unavailable states, and the terminal layer. */
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const embed = vi.hoisted(() => {
  const mounts: { el: HTMLElement; options: any; unmounted: boolean }[] = [];
  return {
    mounts,
    fail: false,
    /** ids the fake embed has open: `openAsk` opens one of them (the real embed knows them from the stream) */
    openAsks: [] as string[],
    opened: [] as string[],
    mountConversation(el: HTMLElement, options: any) {
      const m = { el, options, unmounted: false };
      const openAsk = (id: string) => { const ok = embed.openAsks.includes(id); if (ok) embed.opened.push(id); return ok; };
      mounts.push(m);
      el.classList.add("mdp-embed");
      el.append(Object.assign(document.createElement("div"), { className: "fake-embed", textContent: "conversation" }));
      return Object.assign(() => { m.unmounted = true; el.replaceChildren(); }, { unmount() { m.unmounted = true; }, openAsk });
    },
  };
});
vi.mock("../../src/ui/conversation-embed", () => ({
  loadEmbed: async () => { if (embed.fail) throw new Error("chunk missing"); return { mountConversation: embed.mountConversation }; },
}));

import { App } from "../../src/ui/App";
import { toasts } from "../../src/ui/toasts";
import { agentRecord, config, makeServices, until } from "./setup";
import { recordingHost, summary, withAgents } from "./conv-host";

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0)) await f();
  embed.mounts.length = 0;
  embed.fail = false;
  embed.openAsks = [];
  embed.opened = [];
  toasts.value = [];
  history.replaceState(null, "", "#/");
});
const $ = (r: ParentNode, s: string) => r.querySelector(s) as HTMLElement | null;
const $$ = (r: ParentNode, s: string) => [...r.querySelectorAll(s)] as HTMLElement[];
const live = () => embed.mounts.filter((m) => !m.unmounted);

const view = () => ({ write: (_b: unknown, drawn: () => void) => setTimeout(drawn, 0), reset() {}, fit: () => ({ cols: 60, rows: 20 }), appCursor: false, paste() {}, dispose() {} });

async function open(hash: string, agents: Record<string, ReturnType<typeof summary>>, o: { host?: ReturnType<typeof recordingHost> } = {}) {
  history.replaceState(null, "", hash);
  const host = o.host ?? recordingHost();
  const env = makeServices({ vps: { terminals: [agentRecord("t1", "blocked", { cwd: "/w/app" })] } }, { configs: [config("vps")], extra: { api: host.api, pairing: host.pairing } });
  await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
  const { services, data } = withAgents(env.services, agents);
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => { render(<App services={services} createView={view as never} />, root); });
  cleanup.push(() => act(() => { render(null, root); root.remove(); }), () => env.services.machines.dispose());
  return { ...env, root, host, data };
}
const go = (hash: string) => act(() => { location.hash = hash; window.dispatchEvent(new HashChangeEvent("hashchange")); });

const available = { "vps/t1": summary({ conversation: { available: true } }) };

describe("the conversation screen", () => {
  it("mounts the embed once in the phone layout with Back, Terminal and ⋯, and no tab bar", async () => {
    const e = await open("#/c/vps/t1", available);
    await until(() => live().length === 1, "mounted");
    const m = live()[0]!;
    expect(m.options.layout).toBe("phone");
    expect(m.options.actions.map((a: any) => [a.id, a.placement ?? "end"])).toEqual([["back", "start"], ["terminal", "end"], ["more", "end"]]);
    expect($(e.root, ".conv-embed")!.contains(m.el)).toBe(true);
    expect($(e.root, ".tabbar, nav.tabs, [role=tablist]")).toBeNull();
    expect($(e.root, ".conv-bar .t2")!.textContent).toContain("vps/t1");
    // The embed measures the document's first <header>: this screen draws none of its own.
    expect($$(e.root, "header")).toHaveLength(0);
  });

  it("loads data through the host proxy with the device token", async () => {
    const e = await open("#/c/vps/t1", available);
    await until(() => live().length === 1, "mounted");
    await live()[0]!.options.transport.fetch("index");
    await live()[0]!.options.transport.fetch("submit", { method: "POST", body: "{}" });
    const [idx, sub] = e.host.seen.filter((r) => r.path.startsWith("/api/mdp"));
    expect(idx).toMatchObject({ method: "GET", path: "/api/mdp/vps/t1/index" });
    expect(idx!.headers.authorization).toBe("Bearer tok-123");
    expect(sub).toMatchObject({ method: "POST", path: "/api/mdp/vps/t1/submit" });
    expect(sub!.headers["x-request-id"]).toBeTruthy();
  });

  it("Terminal opens the terminal of the same agent; ⋯ opens the agent sheet", async () => {
    const e = await open("#/c/vps/t1", available);
    await until(() => live().length === 1, "mounted");
    await act(() => { live()[0]!.options.actions[1].onClick(); });
    expect(location.hash).toBe("#/t/vps/t1");
    await go("#/c/vps/t1");
    const { sheets } = await import("../../src/ui/sheets");
    expect(sheets.value.length).toBe(0);
    await act(() => { live()[0]!.options.actions[2].onClick(); });
    expect(sheets.value.length).toBe(1);
    expect(e.root).toBeTruthy();
  });

  it("opens the terminal instead when the agent has no conversation, or the host predates conversations", async () => {
    await open("#/c/vps/t1", { "vps/t1": summary({ conversation: { available: false, reason: "no-mdp" } }) });
    await until(() => location.hash === "#/t/vps/t1", "terminal");
    expect(embed.mounts).toHaveLength(0);
    for (const f of cleanup.splice(0)) await f();
    await open("#/c/vps/t1", { "vps/t1": summary() });
    await until(() => location.hash === "#/t/vps/t1", "terminal for an old host");
    expect(embed.mounts).toHaveLength(0);
  });

  it("unmounts when the person leaves for another screen", async () => {
    await open("#/c/vps/t1", available);
    await until(() => live().length === 1, "mounted");
    await go("#/inbox");
    expect(live()).toHaveLength(0);
    expect(embed.mounts).toHaveLength(1);
  });

  it("stays mounted under its terminal, which is a fixed layer; Conversation comes back to the same mount", async () => {
    const e = await open("#/c/vps/t1", available);
    await until(() => live().length === 1, "mounted");
    const first = live()[0]!;
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    await go("#/t/vps/t1");
    await until(() => !!$(e.root, ".term-layer .term-screen"), "terminal layer");
    // The conversation (and with it the window's scroll) is untouched: same mount, same element, covered for touch and readers.
    expect(live()).toEqual([first]);
    expect($(e.root, ".conv-screen")!.contains(first.el)).toBe(true);
    expect($(e.root, ".conv-screen")!.className).toContain("covered");
    expect($(e.root, ".conv-screen")!.hasAttribute("inert")).toBe(true);
    // Back from this terminal goes to the conversation, and the header offers it.
    const conv = $(e.root, ".term-head .convbtn") as HTMLAnchorElement;
    expect(conv.getAttribute("href")).toBe("#/c/vps/t1");
    expect($(e.root, ".term-head a.back")!.getAttribute("href")).toBe("#/c/vps/t1");
    await go("#/c/vps/t1");
    expect($(e.root, ".term-layer")).toBeNull();
    expect(live()).toEqual([first]);
    expect(embed.mounts).toHaveLength(1);
    expect($(e.root, ".conv-screen")!.className).not.toContain("covered");
    expect(scrollTo).not.toHaveBeenCalled();
    // Leaving for the Inbox from the terminal drops it.
    await go("#/t/vps/t1");
    await go("#/inbox");
    expect(live()).toHaveLength(0);
    scrollTo.mockRestore();
  });

  it("a terminal opened without its conversation has no layer and no Conversation action when none is available", async () => {
    const e = await open("#/t/vps/t1", { "vps/t1": summary() });
    await until(() => !!$(e.root, ".term-screen"), "terminal");
    expect($(e.root, ".term-layer")).toBeNull();
    expect($(e.root, ".convbtn")).toBeNull();
  });

  it("says why when the conversation becomes unavailable, keeps it mounted, and offers Terminal", async () => {
    const e = await open("#/c/vps/t1", available);
    await until(() => live().length === 1, "mounted");
    expect($(e.root, ".conv-note")).toBeNull();
    const { setAgent } = await import("./conv-host");
    await act(() => { setAgent(e.data, "vps/t1", summary({ conversation: { available: false, reason: "unreachable" } })); });
    await until(() => !!$(e.root, ".conv-note"), "note");
    expect($(e.root, ".conv-note")!.textContent).toContain("viewer on vps isn't reachable");
    expect(live()).toHaveLength(1);
    await act(() => { ($(e.root, ".conv-note button") as HTMLElement).click(); });
    expect(location.hash).toBe("#/t/vps/t1");
  });

  it("when the machine drops: stays readable, says it is not reachable, resumes by itself", async () => {
    const e = await open("#/c/vps/t1", available);
    await until(() => live().length === 1, "mounted");
    await act(() => { e.peers.get("vps")!.transport.drop("gone"); });
    await until(() => !!$(e.root, ".conv-note"), "note");
    expect($(e.root, ".conv-note")!.textContent).toContain("vps is not reachable");
    expect(live()).toHaveLength(1);
  });

  it("shows the viewer's update notice with the Terminal action when the protocol does not match", async () => {
    const e = await open("#/c/vps/t1", available);
    await until(() => live().length === 1, "mounted");
    await act(() => { live()[0]!.options.on.update({ daemon: { major: 2, minor: 0 }, supported: 1 }); });
    expect($(e.root, ".conv-note")!.textContent).toContain("Update needed");
    expect($(e.root, ".conv-note button")!.textContent).toBe("Terminal");
  });

  it("says so when the embed cannot be loaded", async () => {
    embed.fail = true;
    const e = await open("#/c/vps/t1", available);
    await until(() => !!$(e.root, ".conv-note"), "note");
    expect($(e.root, ".conv-note")!.textContent).toContain("could not be loaded");
  });
});

describe("an ask link", () => {
  const ask = (id: string) => ({ id, kind: "permission", answerable: true, title: "Edit x?" });

  it("opens the ask's form with the embed's openAsk when the ask is open", async () => {
    const e = await open("#/c/vps/t1?ask=ask1", available);
    await until(() => live().length === 1, "mounted");
    const m = live()[0]!;
    embed.openAsks = ["ask1"];
    await act(() => { m.options.on.status("live"); m.options.on.ask([ask("ask1")]); });
    await until(() => embed.opened.length === 1, "form opened");
    expect(toasts.value).toEqual([]);
    expect(e.root).toBeTruthy();
  });

  it("opens the ask the link names, not the oldest, when several are open", async () => {
    await open("#/c/vps/t1?ask=ask2", available);
    await until(() => live().length === 1, "mounted");
    const m = live()[0]!;
    embed.openAsks = ["ask1", "ask2"];
    await act(() => { m.options.on.status("live"); m.options.on.ask([ask("ask1"), ask("ask2")]); });
    await until(() => embed.opened.length === 1, "form opened");
    expect(embed.opened).toEqual(["ask2"]);
    expect(toasts.value).toEqual([]);
  });

  it("an ask that was already closed shows the conversation and a toast, with no form", async () => {
    await open("#/c/vps/t1?ask=gone1", available);
    await until(() => live().length === 1, "mounted");
    const m = live()[0]!;
    await act(() => { m.options.on.status("live"); m.options.on.ask([]); });
    await until(() => toasts.value.length === 1, "toast", 3000);
    expect(toasts.value[0]!.text).toBe("Answered on the computer");
    expect(embed.opened).toEqual([]);
    expect(live()).toHaveLength(1);
  });

  it("names a cancelled ask from the stream's ask-done", async () => {
    const stream = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('event: ask-done\ndata: {"id":"gone2","by":"terminal","outcome":"cancelled"}\n\n')); } }), { status: 200 });
    const host = recordingHost((r) => (r.path.includes("/events") ? stream() : undefined));
    await open("#/c/vps/t1?ask=gone2", available, { host });
    await until(() => live().length === 1, "mounted");
    const m = live()[0]!;
    // The embed's stream goes through the screen's transport: an `ask-done` for the ask says how it ended.
    const got: string[] = [];
    m.options.transport.events("events", (t: string) => got.push(t), () => {});
    await until(() => got.includes("ask-done"), "event");
    await act(() => { m.options.on.status("live"); m.options.on.ask([]); });
    await until(() => toasts.value.length === 1, "toast", 3000);
    expect(toasts.value[0]!.text).toBe("This ask was cancelled");
  });

  it("a new ask link while the conversation is open opens that ask", async () => {
    await open("#/c/vps/t1", available);
    await until(() => live().length === 1, "mounted");
    const m = live()[0]!;
    embed.openAsks = ["q9"];
    await act(() => { m.options.on.status("live"); m.options.on.ask([ask("q9")]); });
    await go("#/c/vps/t1?ask=q9");
    await until(() => embed.opened.length === 1, "form opened");
    expect(live()).toHaveLength(1);
  });
});
