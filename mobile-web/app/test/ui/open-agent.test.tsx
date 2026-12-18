// @vitest-environment jsdom
/** Where a tap on an agent leads (design D5): its conversation when the host says one is available, else its terminal. */
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { App } from "../../src/ui/App";
import { agentHref, agentTarget, hostMachineName, openAgent } from "../../src/ui/open-agent";
import { resultHref } from "../../src/ui/screens/Search";
import { closeAllSheets } from "../../src/ui/sheets";
import { openChatSheet } from "../../src/ui/sheets/ChatSheets";
import { chatsUi } from "../../src/ui/use-chats";
import { agentRecord, config, layoutDoc, makeServices, until } from "./setup";
import { summary, withAgents } from "./conv-host";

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
const fr = (id: string, title: string, dir: string, minAgo: number) => ({ id, agent: "claude", title, directory: dir, timestamp: iso(minAgo), message_count: 4, account: "", resume_command: ["claude", "--resume", id] });

const fakeView = () => ({ write: (_b: unknown, drawn: () => void) => setTimeout(drawn, 0), reset() {}, fit: () => ({ cols: 60, rows: 20 }), appCursor: false, paste() {}, dispose() {} });
const terminals = [
  { ...agentRecord("t1", "blocked", { cwd: "/w/app" }), ...ses("claude", "a") },
  { ...agentRecord("t2", "working", { cwd: "/w/app", app: "codex" }), ...ses("codex", "z") },
  { ...agentRecord("t3", "idle", { cwd: "/w/app" }), ...ses("claude", "c") },
];
const agents = {
  "vps/t1": summary({ conversation: { available: true } }),
  "vps/t2": summary({ conversation: { available: false, reason: "not-claude" } }),
  "vps/t3": summary({ conversation: { available: false, reason: "no-session" } }),
};

async function mount(hash: string, o: { host?: boolean } = {}) {
  history.replaceState(null, "", hash);
  const env = makeServices({ vps: { terminals, doc: layoutDoc } }, { configs: [config("vps")] });
  await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
  const services = o.host === false ? env.services : withAgents(env.services, agents).services;
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => { render(<App services={services} createView={fakeView as never} />, root); });
  cleanup.push(() => act(() => { render(null, root); root.remove(); }), () => env.services.machines.dispose());
  return { ...env, services, root };
}
const click = (el: HTMLElement | null) => act(() => { el!.click(); });
const rowFor = (root: ParentNode, address: string) => $$(root, ".arow").find((r) => r.dataset.address === address)!;

describe("agentHref and openAgent", () => {
  it("picks the conversation only when the host says it is available", async () => {
    const e = await mount("#/inbox");
    expect(agentHref(e.services, "vps", "t1")).toBe("#/c/vps/t1");
    expect(agentHref(e.services, "vps", "t2")).toBe("#/t/vps/t2");
    expect(agentHref(e.services, "vps", "t3")).toBe("#/t/vps/t3");
    expect(agentHref(e.services, "vps", "nope")).toBe("#/t/vps/nope");
    openAgent(e.services, "vps", "t1");
    expect(location.hash).toBe("#/c/vps/t1");
  });

  it("an older host, or none, opens terminals", async () => {
    const e = await mount("#/inbox", { host: false });
    expect(agentHref(e.services, "vps", "t1")).toBe("#/t/vps/t1");
  });
});

describe("a paired computer whose stored name differs from the host's own name for it", () => {
  // The hub keys agents by the host's machine name (`snapshot.machine`); a host-paired machine stored under another
  // name (the host's hostname changed since pairing, or the phone is a release behind) must still find its agents.
  it("looks agents up under the host's name, and names the machine so for the proxy", async () => {
    history.replaceState(null, "", "#/inbox");
    const env = makeServices({ "host:old-name": { terminals, doc: layoutDoc } }, { configs: [config("host:old-name", { name: "old-name", source: "host" } as never)] });
    await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
    cleanup.push(() => env.services.machines.dispose());
    const { services } = withAgents(env.services, { "studio/t1": summary({ conversation: { available: true } }) }); // withAgents: machine "studio"
    expect(agentHref(services, "host:old-name", "t1")).toBe("#/c/host%3Aold-name/t1");
    expect(agentTarget(services, services.hostData, "host:old-name", "t1")?.machine).toBe("studio");
    // A hand-added machine is not the host's: it keeps its own name.
    expect(hostMachineName({ config: { name: "mine" } }, services.hostData)).toBe("mine");
    // The stored name wins while the host knows an agent under it.
    expect(hostMachineName({ config: { name: "studio", source: "host" } }, services.hostData, "t1")).toBe("studio");
  });
});

describe("what a tap opens", () => {
  it("Inbox rows: a Claude agent with a conversation opens it, any other opens its terminal", async () => {
    const e = await mount("#/inbox");
    await until(() => $$(e.root, ".arow").length === 3, "rows");
    await click(rowFor(e.root, "t1"));
    expect(location.hash).toBe("#/c/vps/t1");
    history.replaceState(null, "", "#/inbox");
    await click(rowFor(e.root, "t2"));
    expect(location.hash).toBe("#/t/vps/t2");
    history.replaceState(null, "", "#/inbox");
    await click(rowFor(e.root, "t3"));
    expect(location.hash).toBe("#/t/vps/t3");
  });

  it("Inbox rows open terminals on a host that predates conversations", async () => {
    const e = await mount("#/inbox", { host: false });
    await until(() => $$(e.root, ".arow").length === 3, "rows");
    await click(rowFor(e.root, "t1"));
    expect(location.hash).toBe("#/t/vps/t1");
  });

  it("the Spaces tree rows and the Space screen's terminals", async () => {
    const e = await mount("#/spaces");
    await until(() => $$(e.root, ".arow").length > 0, "tree rows");
    await click($$(e.root, ".arow").find((r) => r.dataset.address === "t1")!);
    expect(location.hash).toBe("#/c/vps/t1");
    history.replaceState(null, "", "#/space/vps/s-api");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await until(() => $$(e.root, "a.term-row").length > 0, "space terminals");
    expect($$(e.root, "a.term-row").map((a) => a.getAttribute("href"))).toEqual(["#/c/vps/t1"]);
  });

  it("Search results", () => {
    const hit = (kind: string) => ({ kind, machineId: "vps", address: "t1" }) as never;
    expect(resultHref(hit("agent"))).toBe("#/t/vps/t1");
    expect(resultHref(hit("agent"), (m, a) => `#/c/${m}/${a}`)).toBe("#/c/vps/t1");
    expect(resultHref(hit("terminal"), () => "x")).toBe("x");
  });

  it("old #/t links still open the terminal, even for a Claude agent with a conversation", async () => {
    const e = await mount("#/t/vps/t1");
    await until(() => !!$(e.root, ".term-screen"), "terminal");
    expect(location.hash).toBe("#/t/vps/t1");
    expect($(e.root, ".conv-screen")).toBeNull();
  });
});

describe("the Chats tab", () => {
  async function chats() {
    history.replaceState(null, "", "#/");
    chatsUi.value = { days: 14, more: new Proxy({} as Record<string, number>, { get: () => 999 }) }; // closed chats start behind "Show more"
    const env = makeServices({ vps: { terminals, doc: null } }, { configs: [config("vps")] });
    env.services.chats.patch("vps", { recent: { days: 14, at: Date.now(), repos: { "/w/app": "/w/app/.git" }, gone: [], lineage: "", sessions: [
      fr("a", "limits", "/w/app", 3), fr("z", "audit", "/w/app", 4), fr("c", "third", "/w/app", 5), fr("old", "closed one", "/w/app", 120),
    ] as any } });
    const { services } = withAgents(env.services, agents);
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => { render(<App services={services} createView={fakeView as never} />, root); });
    cleanup.push(() => act(() => { render(null, root); root.remove(); }), () => env.services.machines.dispose());
    await until(() => $$(root, ".crow.running").length >= 3 && $$(root, ".crow.closed").length >= 1, "rows");
    return { ...env, services, root };
  }
  const rowOf = (root: ParentNode, name: string) => $$(root, "[data-testid=chat-row]").find((r) => text($(r, ".name")) === name)!;

  it("a running Claude chat with a conversation goes straight to it; the others open the sheet", async () => {
    const e = await chats();
    await click(rowOf(e.root, "limits"));
    expect(location.hash).toBe("#/c/vps/t1");
    history.replaceState(null, "", "#/");
    // a running agent with no conversation, and a closed chat: the conversation sheet, as before
    await click(rowOf(e.root, "audit"));
    expect(location.hash).toBe("#/");
    await until(() => !!$(e.root, ".sheet"), "sheet for a running chat without a conversation");
    closeAllSheets();
    await click(rowOf(e.root, "closed one"));
    await until(() => !!$(e.root, ".sheet"), "sheet for a closed chat");
  });

  it("the sheet's Open leads to the conversation when there is one, else the terminal", async () => {
    const e = await chats();
    await act(() => { openChatSheet({ machine: "vps", key: "claude:a" }); });
    await until(() => !!$(e.root, ".sheet"), "sheet");
    await click($$(e.root, ".sheet .btn.primary").find((b) => text(b) === "Open")!);
    expect(location.hash).toBe("#/c/vps/t1");
    history.replaceState(null, "", "#/");
    closeAllSheets();
    await act(() => { openChatSheet({ machine: "vps", key: "codex:z" }); });
    await until(() => !!$(e.root, ".sheet"), "sheet 2");
    await click($$(e.root, ".sheet .btn.primary").find((b) => text(b) === "Open")!);
    expect(location.hash).toBe("#/t/vps/t2");
  });
});
