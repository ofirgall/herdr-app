// @vitest-environment jsdom
/** Web panes: Spaces rows, and the web pane screen (tickets from the host, frames, pages it can't show). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpacesScreen } from "../../src/ui/screens/Spaces";
import { WebScreen } from "../../src/ui/screens/Web";
import { parseRoute, hrefOf } from "../../src/ui/route";
import { $, $$, byText, click, mount } from "./render";
import { config, makeServices, until, type MachineScript } from "./setup";
import { TOKEN } from "../host/fake-host";
import { pushEnv, type PushEnvOptions } from "../host/fake-push";

let cleanup: (() => unknown)[] = [];
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => { consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k)); });
afterEach(async () => {
  for (const f of cleanup.splice(0)) await f();
  // The device token is a bearer secret: nothing may print it.
  for (const s of consoleSpies) {
    for (const call of s.mock.calls) expect(JSON.stringify(call.map(String))).not.toContain(TOKEN);
    s.mockRestore();
  }
});

const term = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });
const web = (id: string, url: string) => ({ id, type: "block", content: { mod: "@web", props: { url } } });
const studioDoc = (extra: unknown[] = []) => ({
  spaces: [{ id: "s-site", name: "site", folder: "/Users/me/site", tabs: [
    { id: "c1", name: "work", root: { id: "r", type: "row", children: [
      term("p1", "t1"),
      web("w1", "http://127.0.0.1:5174/d/notes"),
      web("w2", "https://docs.example.com/guide"),
      web("w3", "file:///Users/me/report.html"),
      web("w4", "http://nas.local:8080/"),
      ...extra,
    ] } },
  ] }],
});
const mbAirDoc = { spaces: [{ id: "s-ios", name: "ios", folder: "/Users/me/ios", tabs: [{ id: "c1", name: "", root: web("w1", "http://localhost:3000/") }] }] };
const studioCfg = config("host:studio", { name: "studio", source: "host", hostComputer: "studio" });

function studioScript(doc: () => unknown): MachineScript {
  return {
    terminals: [{ address: "t1", state: "live", title: "", argv: ["bash"] }],
    setup: (peer) => {
      peer.on("machine.list", () => ({ machines: [{ name: "mb-air", id: "mb-air", host: "mb-air.ts.net", target: "mb-air", via: false, state: "connected" }] }));
      peer.on("doc.get", (p: any) => ({ value: p.on === "mb-air" ? mbAirDoc : p.on ? null : doc(), version: 1 }));
    },
  };
}

async function env(o: { push?: PushEnvOptions; configs?: any[]; machines?: Record<string, MachineScript>; doc?: () => unknown } = {}) {
  const pe = pushEnv({ paired: true, ios: false, ...o.push });
  const machines = o.machines ?? { "host:studio": studioScript(o.doc ?? (() => studioDoc())) };
  const s = makeServices(machines, { configs: o.configs ?? [studioCfg], extra: pe.extra });
  cleanup.push(() => s.services.machines.dispose());
  await until(() => s.services.machines.list().every((x) => x.state.status.kind === "connected"), "connected");
  return { ...pe, ...s };
}

const ticketCalls = (e: { host: any }) => e.host.calls("/api/web/open", "POST");

describe("web panes in Spaces", () => {
  it("lists them beside the terminals: globe, host:port or file name, the machine of another machine's space", async () => {
    const e = await env();
    await until(() => e.services.machines.get("host:studio")!.state.layout.spaces.length === 2, "mb-air's layout");
    const m = await mount(e.services, <SpacesScreen />);
    cleanup.push(m.unmount);
    for (const h of $$(m.root, ".space-head")) await click(h);
    const rows = $$(m.root, ".web-row");
    expect(rows.map((r) => r.querySelector(".label")!.textContent)).toEqual(["127.0.0.1:5174", "docs.example.com", "report.html", "nas.local:8080", "localhost:3000"]);
    expect(rows.every((r) => r.querySelector(".web-icon svg"))).toBe(true);
    expect(rows[0]!.getAttribute("href")).toBe("#/w/host%3Astudio/w1");
    expect(rows[4]!.getAttribute("href")).toBe("#/w/host%3Astudio/mb-air%2Fw1");
    expect(rows[4]!.querySelector(".addr")!.textContent).toBe("mb-air");
    expect(rows[0]!.querySelector(".addr")).toBeNull();
    // The terminal row is still there, before the web rows.
    expect($$(m.root, ".term-row:not(.web-row)").length).toBe(1);
    expect(e.host.calls("/api/web")[0]!.auth).toBe(`Bearer ${TOKEN}`);
  });

  it("follows the layout: a web pane opened on the desktop shows up without a refresh", async () => {
    let doc = studioDoc();
    const e = await env({ doc: () => doc });
    const m = await mount(e.services, <SpacesScreen />);
    cleanup.push(m.unmount);
    await click($(m.root, ".space-head"));
    expect($$(m.root, ".web-row").length).toBe(4);
    doc = studioDoc([web("w9", "http://localhost:8000/")]);
    e.peers.get("host:studio")!.data(1, JSON.stringify({ method: "event", params: { seq: 9, type: "doc" } }) + "\n");
    await until(() => $$(m.root, ".web-row").length === 5, "new row");
    expect($$(m.root, ".web-row").at(-1)!.textContent).toContain("localhost:8000");
  });

  it("without a host (not paired, or a hand-added machine) localhost rows are disabled with a note; other pages stay open", async () => {
    const e = await env({ push: { paired: false }, configs: [config("vps")], machines: { vps: { doc: studioDoc() } } });
    const m = await mount(e.services, <SpacesScreen />);
    cleanup.push(m.unmount);
    await click($(m.root, ".space-head"));
    const rows = $$(m.root, ".web-row");
    expect(rows[0]!.tagName).toBe("DIV");
    expect(rows[0]!.getAttribute("aria-disabled")).toBe("true");
    expect(rows[0]!.textContent).toContain("Needs the Herdr host on your computer");
    expect(rows[1]!.tagName).toBe("A");
    expect(e.host.calls("/api/web").length).toBe(0);
  });

  it("a hand-added machine on a paired phone: disabled too", async () => {
    const e = await env({ configs: [config("vps")], machines: { vps: { doc: studioDoc() } } });
    const m = await mount(e.services, <SpacesScreen />);
    cleanup.push(m.unmount);
    await click($(m.root, ".space-head"));
    expect($$(m.root, ".web-row.off").map((r) => r.querySelector(".web-note")!.textContent)).toEqual(["Needs the Herdr host on your computer"]);
  });

  it("when the host says its web origin is unavailable: disabled with its reason", async () => {
    const e = await env();
    e.host.web = { available: false, reason: "port 8444 is served by something else" };
    const m = await mount(e.services, <SpacesScreen />);
    cleanup.push(m.unmount);
    await click($(m.root, ".space-head"));
    await until(() => !!$(m.root, ".web-row.off"), "disabled");
    expect($(m.root, ".web-row.off")!.textContent).toContain("port 8444 is served by something else");
  });
});

describe("the web pane screen", () => {
  const back = { name: "spaces" } as const;
  async function open(blockId: string, o: Parameters<typeof env>[0] = {}, openWindow?: any) {
    const e = await env(o);
    if (blockId.includes("/")) await until(() => e.services.machines.get("host:studio")!.state.layout.spaces.length === 2, "mb-air's layout");
    const m = await mount(e.services, <WebScreen machineId="host:studio" blockId={blockId} back={back} openWindow={openWindow} />);
    cleanup.push(m.unmount);
    return { ...e, ...m };
  }
  const frame = (root: HTMLElement) => $(root, "iframe.web-frame") as HTMLIFrameElement | null;

  it("routes #/w/<machine>/<block id>", () => {
    expect(parseRoute("#/w/host%3Astudio/mb-air%2Fw1")).toEqual({ name: "web", machineId: "host:studio", blockId: "mb-air/w1" });
    expect(hrefOf({ name: "web", machineId: "studio", blockId: "w1" })).toBe("#/w/studio/w1");
  });

  it("asks the host for a ticket for this machine and url, and loads the ticket URL in the frame (never the token)", async () => {
    const e = await open("w1");
    await until(() => !!frame(e.root), "frame");
    expect(ticketCalls(e)).toEqual([{ method: "POST", path: "/api/web/open", auth: `Bearer ${TOKEN}`, body: { machine: "studio", url: "http://127.0.0.1:5174/d/notes" } }]);
    const f = frame(e.root)!;
    expect(f.getAttribute("src")).toBe("https://studio.ts.net:8444/__herdr/open?t=ticket-1&to=%2F");
    expect(f.getAttribute("src")).not.toContain(TOKEN);
    expect(f.getAttribute("allow")).toBe("clipboard-read; clipboard-write; fullscreen");
    expect(f.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(f.hasAttribute("sandbox")).toBe(false);
    expect($(e.root, ".web-head .t1")!.textContent).toBe("127.0.0.1:5174");
    expect($(e.root, ".back")!.getAttribute("href")).toBe("#/spaces");
    expect($(e.root, ".info-btn")).toBeNull();
  });

  it("another machine's pane names that machine", async () => {
    const e = await open("mb-air/w1");
    await until(() => !!frame(e.root), "frame");
    expect(ticketCalls(e)[0]!.body).toEqual({ machine: "mb-air", url: "http://localhost:3000/" });
  });

  it("Reload gets a fresh ticket", async () => {
    const e = await open("w1");
    await until(() => !!frame(e.root), "frame");
    await click($(e.root, "[aria-label=Reload]"));
    await until(() => frame(e.root)?.getAttribute("src")?.includes("ticket-2") === true, "second ticket");
    expect(ticketCalls(e).length).toBe(2);
  });

  it("Open in Safari opens a new tab, then sends it to a fresh ticket", async () => {
    const tab = { opener: {} as unknown, location: { href: "" }, close: vi.fn() };
    const openWindow = vi.fn(() => tab as unknown as Window);
    const e = await open("w1", {}, openWindow);
    await until(() => !!frame(e.root), "frame");
    await click($(e.root, "[aria-label='Open in Safari']"));
    expect(openWindow).toHaveBeenCalledWith("", "_blank");
    await until(() => tab.location.href !== "", "tab sent");
    expect(tab.location.href).toContain("ticket-2");
    expect(tab.opener).toBeNull();
    expect(ticketCalls(e).length).toBe(2);
  });

  it("in the iOS home screen app, Open in Safari offers a link to tap (a new tab needs a tap of its own)", async () => {
    const openWindow = vi.fn(() => null);
    const e = await open("w1", { push: { ios: true, standalone: true } }, openWindow);
    await until(() => !!frame(e.root), "frame");
    await click($(e.root, "[aria-label='Open in Safari']"));
    await until(() => !!document.querySelector(".sheet a"), "link");
    const a = document.querySelector(".sheet a") as HTMLAnchorElement;
    expect(a.getAttribute("href")).toContain("ticket-2");
    expect(a.getAttribute("target")).toBe("_blank");
    expect(openWindow).not.toHaveBeenCalled();
  });

  it.each([
    [403, "studio won't open this page: it's no longer a localhost web pane in this space."],
    [409, "Web pages aren't available from studio: port 8444 is taken"],
    [502, "studio can't be reached."],
  ])("a %i says so, with Try again", async (status, text) => {
    const e = await env();
    e.host.webOpen = { status, error: "port 8444 is taken" };
    const m = await mount(e.services, <WebScreen machineId="host:studio" blockId="w1" back={back} />);
    cleanup.push(m.unmount);
    await until(() => !!$(m.root, "[role=alert]"), "error");
    expect($(m.root, "[role=alert]")!.textContent).toBe(text);
    expect(frame(m.root)).toBeNull();
    e.host.webOpen = { status: 200 };
    await click(byText(m.root, "button", "Try again"));
    await until(() => !!frame(m.root), "frame after retry");
  });

  it("a 502 for another machine names it; a host that can't be reached says so", async () => {
    const e = await open("mb-air/w1");
    await until(() => !!frame(e.root), "frame");
    e.host.webOpen = { status: 502 };
    await click($(e.root, "[aria-label=Reload]"));
    await until(() => !!$(e.root, "[role=alert]"), "error");
    expect($(e.root, "[role=alert]")!.textContent).toBe("mb-air can't be reached.");
    e.host.down = true;
    await click(byText(e.root, "button", "Try again"));
    await until(() => /Couldn't reach studio/.test($(e.root, "[role=alert]")?.textContent ?? ""), "network error");
  });

  it.each([
    ["w3", "file:///Users/me/report.html", "report.html"],
    ["w4", "http://nas.local:8080/", "nas.local:8080"],
  ])("%s (%s) shows Open on your computer with the address and Copy, without asking the host", async (id, url, label) => {
    const e = await open(id);
    await until(() => /Open on your computer/.test(e.root.textContent ?? ""), "message");
    expect($(e.root, ".web-url")!.textContent).toBe(url);
    expect($(e.root, ".web-head .t1")!.textContent).toBe(label);
    await click(byText(e.root, "button", /Copy address/));
    expect(e.clipboard.writeText).toHaveBeenCalledWith(url);
    await until(() => /Copied/.test(e.root.textContent ?? ""), "copied");
    expect(frame(e.root)).toBeNull();
    expect(ticketCalls(e).length).toBe(0);
    expect(($(e.root, "[aria-label=Reload]") as HTMLButtonElement).disabled).toBe(true);
  });

  it("a public https page loads directly, and Open in Safari opens it as is", async () => {
    const openWindow = vi.fn(() => null);
    const e = await open("w2", {}, openWindow);
    await until(() => !!frame(e.root), "frame");
    expect(frame(e.root)!.getAttribute("src")).toBe("https://docs.example.com/guide");
    await click($(e.root, "[aria-label='Open in Safari']"));
    expect(openWindow).toHaveBeenCalledWith("https://docs.example.com/guide", "_blank");
    expect(ticketCalls(e).length).toBe(0);
  });

  it("a localhost page on a hand-added machine needs the host", async () => {
    const e = await env({ push: { paired: false }, configs: [config("vps")], machines: { vps: { doc: studioDoc() } } });
    const m = await mount(e.services, <WebScreen machineId="vps" blockId="w1" back={back} />);
    cleanup.push(m.unmount);
    await until(() => /Needs the Herdr host on your computer/.test(m.root.textContent ?? ""), "note");
    expect(frame(m.root)).toBeNull();
    expect(ticketCalls(e).length).toBe(0);
  });
});
