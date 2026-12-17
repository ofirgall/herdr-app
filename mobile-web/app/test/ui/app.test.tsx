// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { act } from "preact/test-utils";
import { render } from "preact";
import { App } from "../../src/ui/App";
import type { ViewFactory } from "../../src/ui/screens/Terminal";
import { SpacesScreen } from "../../src/ui/screens/Spaces";
import { OPEN_MESSAGE } from "../../src/sw/handlers";
import { $, $$, mount } from "./render";
import { agentRecord, config, makeServices, until, type MachineScript } from "./setup";
import { FakeNotification, pushEnv, type PushEnvOptions } from "../host/fake-push";

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});

const view: ViewFactory = () => ({ write: (_b, drawn) => setTimeout(drawn, 0), reset() {}, fit: () => ({ cols: 60, rows: 20 }), appCursor: false, paste() {}, dispose() {} });

let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); history.replaceState(null, "", "#/"); });

const attaching = (channel: number): MachineScript["setup"] => (peer) => peer.on("terminal.attach", () => ({ channel, terminal: {}, automatic_input: true }));

async function app(hash: string, machines: Record<string, MachineScript>, configs: ReturnType<typeof config>[], o: PushEnvOptions = {}) {
  history.replaceState(null, "", hash);
  const env = pushEnv({ paired: configs.some((c) => c.source === "host"), permission: "granted", ...o });
  const s = makeServices(machines, { configs, extra: env.extra });
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => { render(<App services={s.services} createView={view} />, root); });
  cleanup.push(() => act(() => { render(null, root); root.remove(); }), () => s.services.machines.dispose());
  return { ...env, ...s, root };
}

const studio = config("host:studio", { name: "studio", source: "host", hostComputer: "studio" });
const mbAir = config("host:mb-air", { name: "mb-air", source: "host", hostComputer: "studio" });

describe("the app", () => {
  it("opens on Welcome with no machines and no pairing", async () => {
    const { root } = await app("#/", {}, []);
    expect(location.hash).toBe("#/welcome");
    expect(root.textContent).toContain("Pair with your computer");
    expect($(root, ".tabbar")).toBeNull();
  });

  it("a push link names the machine as the host does (`studio`) and finds host:studio", async () => {
    const { peers, root } = await app("#/t/studio/t1", { "host:studio": { terminals: [agentRecord("t1", "blocked", { turn: 1 })], setup: attaching(5) } }, [studio]);
    await until(() => !!peers.get("host:studio")?.calls.some((c) => c.method === "terminal.attach"), "attached");
    expect(peers.get("host:studio")!.calls.find((c) => c.method === "terminal.attach")!.params.terminal).toBe("t1");
    expect($(root, ".t2")!.textContent).toContain("studio/t1");
  });

  it("a forwarded agent's link goes straight to its machine when that one is connected", async () => {
    const machines = {
      "host:studio": { terminals: [agentRecord("mb-air/t3", "blocked", { turn: 1 })], setup: attaching(5) },
      "host:mb-air": { terminals: [agentRecord("t3", "blocked", { turn: 1 })], setup: attaching(6) },
    };
    // Connect first (a link tapped while the app is open), then follow it.
    const e = await app("#/agents", machines, [studio, mbAir]);
    await until(() => e.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
    await act(() => { location.hash = "#/t/studio/mb-air%2Ft3"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
    await until(() => !!e.peers.get("host:mb-air")!.calls.some((c) => c.method === "terminal.attach"), "attached on mb-air");
    expect(e.peers.get("host:mb-air")!.calls.find((c) => c.method === "terminal.attach")!.params.terminal).toBe("t3");
    expect(e.peers.get("host:studio")!.calls.some((c) => c.method === "terminal.attach")).toBe(false);
  });

  it("a forwarded agent whose machine isn't added opens through the forwarding computer", async () => {
    const machines = { "host:studio": { terminals: [agentRecord("nas/t2", "blocked", { turn: 1 })], setup: attaching(5) } };
    const e = await app("#/t/studio/nas%2Ft2", machines, [studio]);
    await until(() => !!e.peers.get("host:studio")?.calls.some((c) => c.method === "terminal.attach"), "attached");
    expect(e.peers.get("host:studio")!.calls.find((c) => c.method === "terminal.attach")!.params.terminal).toBe("nas/t2");
    // Typing goes to the same channel on studio's core.
    await until(() => !$(e.root, ".keybar button")?.hasAttribute("disabled"), "ready");
    await act(() => { ($(e.root, ".quick button") as HTMLElement).click(); });
    expect(e.peers.get("host:studio")!.sent(5).length).toBeGreaterThan(0);
  });

  it("opens the URL a tapped notification passes to an open window", async () => {
    const listeners: ((e: MessageEvent) => void)[] = [];
    const sw = { addEventListener: (_: string, l: any) => listeners.push(l), removeEventListener: () => {} };
    Object.defineProperty(navigator, "serviceWorker", { value: sw, configurable: true });
    try {
      await app("#/agents", { lab: {} }, [config("lab")]);
      await act(() => { for (const l of listeners) l(new MessageEvent("message", { data: { type: OPEN_MESSAGE, url: `${location.origin}/#/t/studio/t1` } })); });
      expect(location.hash).toBe("#/t/studio/t1");
    } finally {
      delete (navigator as any).serviceWorker;
    }
  });

  it("on open: once machines have connected, stale notifications close and the badge is set; again when it comes back", async () => {
    const machines = { "host:studio": { terminals: [agentRecord("t1", "blocked", { turn: 1 }), agentRecord("t2", "working", { turn: 1 })] } };
    history.replaceState(null, "", "#/agents");
    const env = pushEnv({ paired: true, permission: "granted" });
    env.notifications.push(new FakeNotification("studio/t1"), new FakeNotification("studio/t2"));
    const s = makeServices(machines, { configs: [studio], extra: env.extra });
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => { render(<App services={s.services} createView={view} />, root); });
    cleanup.push(() => act(() => { render(null, root); root.remove(); }), () => s.services.machines.dispose());
    await until(() => env.setBadge.mock.calls.length > 0, "synced");
    expect(env.notifications.filter((n) => !n.closed).map((n) => n.tag)).toEqual(["studio/t1"]);
    expect(env.setBadge).toHaveBeenLastCalledWith(1);
    // Answered elsewhere while in the background; the app comes back.
    env.notifications.push(new FakeNotification("studio/t1"));
    s.peers.get("host:studio")!.event(1, 5, "status", "t1", { state: "working", app: "claude" });
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    await act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await until(() => env.setBadge.mock.calls.at(-1)?.[0] === 0, "badge 0");
    expect(env.notifications.filter((n) => !n.closed)).toEqual([]);
  });
});

describe("spaces with forwarded terminals", () => {
  it("links a forwarded terminal in the computer's layout through that computer", async () => {
    const doc = { spaces: [{ id: "s", name: "backup", folder: "/srv", tabs: [{ id: "c", name: "", root: { id: "p", type: "block", content: { terminal: "nas/t2" } } }] }] };
    const s = makeServices({ "host:studio": { terminals: [agentRecord("nas/t2", "blocked", { turn: 1 })], doc } }, { configs: [studio] });
    await until(() => s.services.machines.get("host:studio")!.state.layout.spaces.length === 1, "layout");
    const m = await mount(s.services, <SpacesScreen />);
    cleanup.push(m.unmount, () => s.services.machines.dispose());
    await act(() => { ($(m.root, ".space-head") as HTMLElement).click(); });
    const link = $$(m.root, ".term-row")[0]!;
    expect(link.getAttribute("href")).toBe("#/t/host%3Astudio/nas%2Ft2");
    expect(link.querySelector(".mark")!.classList.contains("needs-you")).toBe(true);
  });
});

describe("the five-slot shell", () => {
  it("shows Inbox, Spaces, +, Pull requests and Search with a needs-you badge; + opens a sheet and keeps the route", async () => {
    const machines = { "host:studio": { terminals: [agentRecord("t1", "blocked", { turn: 1 }), agentRecord("t2", "blocked", { turn: 1 }), agentRecord("t3", "working", { turn: 1 })] } };
    const e = await app("#/", machines, [studio]);
    await until(() => !!$(e.root, ".tabbar .badge"), "badge");
    const items = [...$(e.root, ".tabbar")!.children].map((c) => c.textContent!.replace(/\d+$/, "").trim());
    expect(items).toEqual(["Inbox", "Spaces", "", "Pull requests", "Search"]);
    expect($(e.root, ".tabbar .badge")!.textContent).toBe("2");
    expect($(e.root, ".machine-chip")!.textContent).toBe("studio");
    const hash = location.hash;
    await act(() => { ($(e.root, ".tabbar .plus") as HTMLElement).click(); });
    expect($(e.root, ".sheet")!.textContent).toContain("New agent in an open space");
    expect(location.hash).toBe(hash);
    await act(() => { ($$(e.root, ".sheet .menu-item")[1] as HTMLElement).click(); });
    expect(location.hash).toBe("#/machines/add");
    expect($(e.root, ".sheet")).toBeNull();
  });

  it("Pull requests and Search are wired; Machines is pushed with a back button and no tab bar", async () => {
    const e = await app("#/prs", { lab: {} }, [config("lab")]);
    expect($(e.root, ".screen-title")!.textContent).toBe("Pull requests");
    expect($(e.root, ".tabbar a.active")!.textContent).toContain("Pull requests");
    await act(() => { location.hash = "#/search"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
    expect($(e.root, ".screen-title")!.textContent).toBe("Search");
    await act(() => { location.hash = "#/machines"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
    expect($(e.root, ".tabbar")).toBeNull();
    expect($(e.root, ".back")!.getAttribute("href")).toBe("#/");
  });
});
