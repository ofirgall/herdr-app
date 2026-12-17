// @vitest-environment jsdom
/**
 * A phone paired with a computer reaches its other machines through that computer's core
 * (`machine.list`, forwarded `mb-air/tN` terminals, `doc.get`/`terminal.run` with `on`).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { render } from "preact";
import { App } from "../../src/ui/App";
import type { ViewFactory } from "../../src/ui/screens/Terminal";
import { AgentsScreen } from "../../src/ui/screens/Agents";
import { MachinesScreen } from "../../src/ui/screens/Machines";
import { NewAgentScreen } from "../../src/ui/screens/NewAgent";
import { SpacesScreen } from "../../src/ui/screens/Spaces";
import { parseMachineList } from "../../src/core";
import { $, $$, byText, click, mount } from "./render";
import { agentRecord, config, makeServices, until, type MachineScript } from "./setup";
import { pushEnv } from "../host/fake-push";

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});

let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); history.replaceState(null, "", "#/"); });

const view: ViewFactory = () => ({ write: (_b, drawn) => setTimeout(drawn, 0), reset() {}, fit: () => ({ cols: 60, rows: 20 }), appCursor: false, paste() {}, dispose() {} });

const studio = config("host:studio", { name: "studio", source: "host", hostComputer: "studio" });
const block = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });
const studioDoc = { spaces: [{ id: "s-site", name: "site", folder: "/Users/me/site", tabs: [{ id: "c1", name: "", root: block("p1", "t1") }] }] };
const mbAirDoc = { spaces: [{ id: "s-ios", name: "ios", folder: "/Users/me/ios", tabs: [{ id: "c1", name: "agents", root: block("p3", "t3") }] }] };
const listing = {
  machines: [
    { name: "mb-air", id: "mb-air", host: "mb-air.ts.net", target: "mb-air", via: false, state: "connected" },
    { name: "nas", id: "nas", host: "nas.local", target: "nas", via: false, state: "unavailable", why: "nas: connection timed out" },
    { name: "sandbox-1", state: "connected", temporary: true },
  ],
};

/** studio's core: its own t1, mb-air's t3 forwarded; it reaches mb-air (up) and nas (down). */
function studioScript(extra?: (peer: any) => void): MachineScript {
  return {
    terminals: [agentRecord("t1", "working", { turn: 1, seen: 1 }), agentRecord("mb-air/t3", "blocked", { turn: 2, seen: 1, title: "Run tests?", cwd: "/Users/me/ios" })],
    setup: (peer) => {
      peer.on("machine.list", () => listing);
      peer.on("doc.get", (p: any) => ({ value: p.on === "mb-air" ? mbAirDoc : p.on ? null : studioDoc, version: 1 }));
      peer.on("terminal.attach", () => ({ channel: 5, terminal: {}, automatic_input: true }));
      extra?.(peer);
    },
  };
}

async function connected(machines: Record<string, MachineScript>, configs = [studio]) {
  const env = makeServices(machines, { configs });
  await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
  await until(() => env.services.machines.get("host:studio")!.state.remotes.length === 2, "remotes");
  return env;
}

describe("the machines a computer's core reaches", () => {
  it("machine.list: temporary machines and the core's own name left out; a reason for those not connected", () => {
    const list = parseMachineList({ machines: [...listing.machines, { name: "studio", state: "connected" }, { name: "old", state: "needs_update" }] }, ["studio"]);
    expect(list).toEqual([
      { name: "mb-air", state: "connected", connected: true },
      { name: "nas", state: "unavailable", connected: false, reason: "nas: connection timed out" },
      { name: "old", state: "needs_update", connected: false, reason: "old needs a core update; run hc machine update old" },
    ]);
  });

  it("reads each reached machine's layout through the core, qualified with its name", async () => {
    const env = await connected({ "host:studio": studioScript() });
    cleanup.push(() => env.services.machines.dispose());
    const s = env.services.machines.get("host:studio")!;
    await until(() => s.state.layout.spaces.length === 2, "both layouts");
    expect(env.peers.get("host:studio")!.calls.filter((c) => c.method === "doc.get" && c.params.name === "herdr-app").map((c) => c.params.on)).toEqual([null, "mb-air"]);
    expect(s.state.layout.spaces.map((x) => [x.id, x.machine ?? "", x.tabs[0]!.terminals])).toEqual([
      ["s-site", "", ["t1"]],
      ["mb-air/s-ios", "mb-air", ["mb-air/t3"]],
    ]);
    // The forwarded agent sits in mb-air's space.
    expect(s.state.rows.find((r) => r.address === "mb-air/t3")).toMatchObject({ origin: "mb-air", space: "ios" });
  });

  it("a doc event (local or forwarded) reads the reached machines' layouts again", async () => {
    const env = await connected({ "host:studio": studioScript() });
    cleanup.push(() => env.services.machines.dispose());
    const peer = env.peers.get("host:studio")!;
    const reads = () => peer.calls.filter((c) => c.method === "doc.get" && c.params.name === "herdr-app" && c.params.on === "mb-air").length;
    await until(() => reads() === 1, "first read");
    peer.event(1, 5, "doc", "", { name: "herdr-app", version: 2 });
    await until(() => reads() === 2, "read again");
  });

  it("forwarded agents are rows of their own machine, with its own filter chip", async () => {
    const env = await connected({ "host:studio": studioScript() });
    const m = await mount(env.services, <AgentsScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    await until(() => $$(m.root, ".arow").length === 2, "rows");
    const row = $$(m.root, ".arow").find((r) => r.dataset.address === "mb-air/t3")!;
    expect(row.querySelector(".line2")!.textContent).toContain("mb-air");
    expect(row.textContent).not.toContain("via");
    expect($$(m.root, ".chip").map((c) => c.textContent)).toEqual(["All", "studio", "mb-air"]);
    await click(byText(m.root, ".chip", "mb-air"));
    await until(() => $$(m.root, ".arow").length === 1, "filtered");
    expect($$(m.root, ".arow")[0]!.dataset.address).toBe("mb-air/t3");
    await click(byText(m.root, ".chip", "studio"));
    await until(() => $$(m.root, ".arow")[0]?.dataset.address === "t1", "studio only");
  });

  it("a hand-added machine of the same name, connected directly, still shows the agent once", async () => {
    const mbAir = config("mb-air", { name: "mb-air", host: "mb-air.ts.net" });
    const env = await connected({ "host:studio": studioScript(), "mb-air": { terminals: [agentRecord("t3", "blocked", { turn: 2, seen: 1 })] } }, [studio, mbAir]);
    cleanup.push(() => env.services.machines.dispose());
    expect(env.services.machines.inbox().map((r) => `${r.machineId}:${r.address}`)).toEqual(["mb-air:t3", "host:studio:t1"]);
  });

  it("the Machines screen lists them under the computer, read only, with the reason", async () => {
    const env = await connected({ "host:studio": studioScript() });
    const m = await mount(env.services, <MachinesScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    const through = $(m.root, "[aria-label='Through studio']")!;
    expect(through.textContent).toContain("THROUGH STUDIO");
    expect($$(through, ".through-row").map((r) => r.textContent)).toEqual(["mb-air · connected", "nas · unreachableconnection timed out"]);
    expect($$(through, "button")).toEqual([]);
  });

  it("Spaces: the reached machines' spaces under their name; a forwarded terminal opens through the computer", async () => {
    const env = await connected({ "host:studio": studioScript() });
    await until(() => env.services.machines.get("host:studio")!.state.layout.spaces.length === 2, "layouts");
    const m = await mount(env.services, <SpacesScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose(), () => history.replaceState(null, "", "#/"));
    expect($$(m.root, ".msec .mname").map((h) => h.textContent)).toEqual(["studio", "mb-air", "nas"]);
    expect($(m.root, "[data-machine='mb-air'] .via")!.textContent).toBe("through studio");
    const row = $(m.root, "[data-machine='mb-air'] .arow")!;
    expect(row.dataset.address).toBe("mb-air/t3");
    await click(row);
    expect(location.hash).toBe("#/t/host%3Astudio/mb-air%2Ft3");
  });
});

describe("opening a forwarded agent", () => {
  async function app(hash: string) {
    history.replaceState(null, "", hash);
    const env = pushEnv({ paired: true, permission: "granted" });
    const s = makeServices({ "host:studio": studioScript() }, { configs: [studio], extra: env.extra });
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => { render(<App services={s.services} createView={view} />, root); });
    cleanup.push(() => act(() => { render(null, root); root.remove(); }), () => s.services.machines.dispose());
    return { ...s, root };
  }

  it("a push URL (`/#/t/studio/mb-air%2Ft3`) attaches through the computer's core and names mb-air", async () => {
    const e = await app("#/t/studio/mb-air%2Ft3");
    const studioPeer = () => e.peers.get("host:studio");
    await until(() => !!studioPeer()?.calls.some((c) => c.method === "terminal.attach"), "attached");
    expect(studioPeer()!.calls.find((c) => c.method === "terminal.attach")!.params.terminal).toBe("mb-air/t3");
    expect($(e.root, ".t2")!.textContent).toContain("mb-air/t3");
    expect($(e.root, ".t2")!.textContent).not.toContain("studio/");
  });

  it("a link naming the reached machine (`#/t/mb-air/t3`) also opens through the computer", async () => {
    const e = await app("#/agents");
    await until(() => e.services.machines.get("host:studio")?.state.remotes.length === 2, "remotes");
    await act(() => { location.hash = "#/t/mb-air/t3"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
    await until(() => !!e.peers.get("host:studio")!.calls.some((c) => c.method === "terminal.attach"), "attached");
    expect(e.peers.get("host:studio")!.calls.find((c) => c.method === "terminal.attach")!.params.terminal).toBe("mb-air/t3");
  });
});

describe("new agent on a reached machine", () => {
  const field = (root: HTMLElement, label: string) => $$(root, ".field").find((f) => f.querySelector("span")?.textContent?.startsWith(label))!.querySelector("input, select, textarea") as HTMLSelectElement;
  const pick = async (sel: HTMLSelectElement, value: string) => act(() => { sel.value = value; sel.dispatchEvent(new Event("change", { bubbles: true })); });

  it("lists the computer and the machines it reaches; an unreachable one is disabled with the reason", async () => {
    const env = await connected({ "host:studio": studioScript() });
    const m = await mount(env.services, <NewAgentScreen check={vi.fn(async () => ["claude"])} />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    const options = $$(m.root, ".field select option").slice(0, 3) as HTMLOptionElement[];
    expect(options.map((o) => [o.textContent, o.disabled])).toEqual([["studio", false], ["mb-air", false], ["nas (unreachable)", true]]);
    expect($(m.root, "[data-testid=unavailable]")!.textContent).toBe("nas can't be used now: connection timed out");
  });

  it("checks and starts there: terminal.run on the computer's core with on, labels and mb-air's space", async () => {
    const run = vi.fn((p: any) => ({ address: `${p.on}/t9` }));
    const env = await connected({ "host:studio": studioScript((peer) => peer.on("terminal.run", run)) });
    await until(() => env.services.machines.get("host:studio")!.state.layout.spaces.length === 2, "layouts");
    const check = vi.fn(async () => ["claude", "codex"]);
    const m = await mount(env.services, <NewAgentScreen check={check} />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    expect(field(m.root, "Space").value).toBe("s-site");
    await pick(field(m.root, "Machine"), "host:studio>mb-air");
    await until(() => check.mock.calls.some((c: any[]) => c[3] === "mb-air"), "checked on mb-air");
    // mb-air's own spaces; the folder follows the space.
    expect(($$(field(m.root, "Space"), "option") as HTMLOptionElement[]).map((o) => o.textContent)).toEqual(["ios"]);
    expect((field(m.root, "Folder") as unknown as HTMLInputElement).value).toBe("/Users/me/ios");
    await until(() => !byText(m.root, "button", "Start agent")?.hasAttribute("disabled"), "ready");
    await click(byText(m.root, "button", "Start agent"));
    await until(() => location.hash === "#/t/host%3Astudio/mb-air%2Ft9", "navigated");
    const params = run.mock.calls[0]![0];
    expect(params.on).toBe("mb-air");
    expect(params.labels).toEqual({ "herdr.seen": "0", "herdr.space": "s-ios" });
    expect(params.cwd).toBe("/Users/me/ios");
    expect(env.store.recentFolders("host:studio>mb-air")).toEqual(["/Users/me/ios"]);
    expect(env.store.recentFolders("host:studio")).toEqual([]);
  });
});
