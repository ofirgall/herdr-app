// @vitest-environment jsdom
/** The Space screen: tabs, terminals, web panes (moved here from Spaces), hidden panes, the closed state. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpaceScreen } from "../../src/ui/screens/Space";
import { sheets, closeAllSheets } from "../../src/ui/sheets";
import { PhoneLayoutStore } from "../../src/layout-overrides/store";
import { $, $$, click, mount } from "./render";
import { config, makeServices, until, type MachineScript } from "./setup";
import { TOKEN } from "../host/fake-host";
import { pushEnv, type PushEnvOptions } from "../host/fake-push";

let cleanup: (() => unknown)[] = [];
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
let store: PhoneLayoutStore;
beforeEach(() => {
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k));
});
afterEach(async () => {
  for (const f of cleanup.splice(0)) await f();
  closeAllSheets();
  for (const s of consoleSpies) {
    for (const call of s.mock.calls) expect(JSON.stringify(call.map(String))).not.toContain(TOKEN);
    s.mockRestore();
  }
});

const term = (id: string, terminal: string, extra: object = {}) => ({ id, type: "block", content: { terminal }, ...extra });
const web = (id: string, url: string, extra: object = {}) => ({ id, type: "block", content: { mod: "@web", props: { url } }, ...extra });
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
      peer.on("doc.get", (p: any) => ({ value: p.name !== "herdr-app" ? null : p.on === "mb-air" ? mbAirDoc : p.on ? null : doc(), version: 1 }));
    },
  };
}

async function env(o: { push?: PushEnvOptions; configs?: any[]; machines?: Record<string, MachineScript>; doc?: () => unknown } = {}) {
  const pe = pushEnv({ paired: true, ios: false, ...o.push });
  const machines = o.machines ?? { "host:studio": studioScript(o.doc ?? (() => studioDoc())) };
  const s = makeServices(machines, { configs: o.configs ?? [studioCfg], extra: pe.extra });
  store = s.store.layout;
  cleanup.push(() => s.services.machines.dispose());
  await until(() => s.services.machines.list().every((x) => x.state.status.kind === "connected"), "connected");
  return { ...pe, ...s };
}

const open = async (e: Awaited<ReturnType<typeof env>>, machineId: string, spaceId: string) => {
  const m = await mount(e.services, <SpaceScreen machineId={machineId} spaceId={spaceId} />);
  cleanup.push(m.unmount);
  return m;
};

describe("web panes on the Space screen", () => {
  it("lists them beside the terminals: globe, host:port or file name, the machine of another machine's space", async () => {
    const e = await env();
    await until(() => e.services.machines.get("host:studio")!.state.layout.spaces.length === 2, "mb-air's layout");
    const m = await open(e, "host:studio", "s-site");
    const rows = $$(m.root, ".web-row");
    expect(rows.map((r) => r.querySelector(".label")!.textContent)).toEqual(["127.0.0.1:5174", "docs.example.com", "report.html", "nas.local:8080"]);
    expect(rows.every((r) => r.querySelector(".web-icon svg"))).toBe(true);
    expect(rows[0]!.getAttribute("href")).toBe("#/w/host%3Astudio/w1");
    expect(rows[0]!.querySelector(".addr")).toBeNull();
    expect($$(m.root, ".term-row:not(.web-row)").length).toBe(1);
    expect(e.host.calls("/api/web")[0]!.auth).toBe(`Bearer ${TOKEN}`);
    const far = await open(e, "host:studio", "mb-air/s-ios");
    const row = $(far.root, ".web-row")!;
    expect(row.querySelector(".label")!.textContent).toBe("localhost:3000");
    expect(row.getAttribute("href")).toBe("#/w/host%3Astudio/mb-air%2Fw1");
    expect(row.querySelector(".addr")!.textContent).toBe("mb-air");
  });

  it("follows the layout: a web pane opened on the desktop shows up without a refresh", async () => {
    let doc = studioDoc();
    const e = await env({ doc: () => doc });
    const m = await open(e, "host:studio", "s-site");
    expect($$(m.root, ".web-row").length).toBe(4);
    doc = studioDoc([web("w9", "http://localhost:8000/")]);
    e.peers.get("host:studio")!.data(1, JSON.stringify({ method: "event", params: { seq: 9, type: "doc" } }) + "\n");
    await until(() => $$(m.root, ".web-row").length === 5, "new row");
    expect($$(m.root, ".web-row").at(-1)!.textContent).toContain("localhost:8000");
  });

  it("without a host (not paired, or a hand-added machine) localhost rows are disabled with a note; other pages stay open", async () => {
    const e = await env({ push: { paired: false }, configs: [config("vps")], machines: { vps: { doc: studioDoc() } } });
    const m = await open(e, "vps", "s-site");
    const rows = $$(m.root, ".web-row");
    expect(rows[0]!.tagName).toBe("DIV");
    expect(rows[0]!.getAttribute("aria-disabled")).toBe("true");
    expect(rows[0]!.textContent).toContain("Needs the Herdr host on your computer");
    expect(rows[1]!.tagName).toBe("A");
    expect(e.host.calls("/api/web").length).toBe(0);
  });

  it("a hand-added machine on a paired phone: disabled too", async () => {
    const e = await env({ configs: [config("vps")], machines: { vps: { doc: studioDoc() } } });
    const m = await open(e, "vps", "s-site");
    expect($$(m.root, ".web-row.off").map((r) => r.querySelector(".web-note")!.textContent)).toEqual(["Needs the Herdr host on your computer"]);
  });

  it("when the host says its web origin is unavailable: disabled with its reason", async () => {
    const e = await env();
    e.host.web = { available: false, reason: "port 8444 is served by something else" };
    const m = await open(e, "host:studio", "s-site");
    await until(() => !!$(m.root, ".web-row.off"), "disabled");
    expect($(m.root, ".web-row.off")!.textContent).toContain("port 8444 is served by something else");
  });
});

describe("tabs and panes", () => {
  const doc = {
    spaces: [{ id: "s-api", name: "api", folder: "/home/me/code/api", tabs: [
      { id: "c1", name: "work", focused: "p1", zoomed: "p1", root: { id: "r", type: "row", children: [
        term("p1", "t1"),
        term("p2", "t2", { hidden: true }),
        web("w1", "http://127.0.0.1:5174/", { hidden: true }),
      ] } },
      { id: "c2", name: "", root: { id: "p9", type: "block", content: { terminal: "t3" } } },
      { id: "c3", name: "empty", root: { id: "p8", type: "row", children: [] } },
    ] }],
  };
  const records = [
    { address: "t1", state: "live", title: "fix tests", status: { state: "blocked", app: "claude" }, turn: 1, labels: { "herdr.seen": "0", "codediff.left": "2", "codediff.total": "5" } },
    { address: "t2", state: "live", title: "npm run dev", argv: ["npm", "run", "dev"], labels: { "herdr.watch": "1" } },
  ];
  const scripted = (): Record<string, MachineScript> => ({ vps: { doc, terminals: records } });

  it("one block per tab: number, name, flags; hidden panes dimmed but listed; ended terminals say so", async () => {
    const e = await env({ configs: [config("vps")], machines: scripted() });
    const m = await open(e, "vps", "s-api");
    const heads = $$(m.root, ".sp-tab-head");
    expect(heads.length).toBe(3);
    expect(heads[0]!.querySelector(".sp-num")!.textContent).toBe("1");
    expect(heads[0]!.querySelector(".sp-tab-name")!.textContent).toBe("work");
    expect(heads[0]!.textContent).toContain("2 of 3 panes hidden");
    expect(heads[0]!.textContent).toContain("zoomed");
    expect(heads[0]!.querySelector(".sp-bell")).not.toBeNull();
    expect(heads[1]!.querySelector(".sp-tab-name")!.textContent).toBe("Terminal"); // no live title or program: the word, not "Tab 2"
    const rows = $$(m.root, '[data-tab="c1"] .term-row:not(.web-row)');
    expect(rows.map((r) => r.classList.contains("sp-dim"))).toEqual([false, true]);
    expect($$(m.root, '[data-tab="c1"] div.sp-dim .web-row').length).toBe(1);
    const ended = $(m.root, '[data-tab="c2"] .term-row')!;
    expect(ended.querySelector(".st")!.textContent).toBe("ended");
    expect($(m.root, '[data-tab="c3"]')!.textContent).toContain("empty");
    expect(heads[0]!.querySelector(".sp-review")!.textContent).toBe("2/5");
    expect(rows[0]!.getAttribute("href")).toBe("#/t/vps/t1");
    // review progress is the review glyph and the count; the heading carries the most urgent status
    expect(heads[0]!.querySelector(".sp-review svg")).not.toBeNull();
    expect(heads[0]!.classList.contains("needs-you")).toBe(true);
    expect(heads[0]!.querySelector(".mark.needs-you")).not.toBeNull();
    // program icon on every terminal row; the focused pane is marked
    expect(rows.map((r) => r.querySelector(".pi")?.getAttribute("aria-label"))).toEqual(["claude", "npm"]);
    expect(rows.map((r) => !!r.querySelector(".sp-focus"))).toEqual([true, false]);
  });

  it("the header + opens New agent prefilled with this machine and space", async () => {
    const e = await env({ configs: [config("vps")], machines: scripted() });
    const m = await open(e, "vps", "s-api");
    expect($(m.root, '[aria-label="New agent in this space"]')!.getAttribute("href")).toBe("#/new?machine=vps&space=s-api");
  });

  it("the ⋯ buttons open the space sheet and the tab sheet", async () => {
    const e = await env({ configs: [config("vps")], machines: scripted() });
    const m = await open(e, "vps", "s-api");
    await click($(m.root, '[aria-label="Space options"]'));
    expect(sheets.value.length).toBe(1);
    closeAllSheets();
    await click($(m.root, '[aria-label="Tab 1 options"]'));
    expect(sheets.value.length).toBe(1);
  });

  it("opening a space marks it opened on the phone, and writes nothing to the computer", async () => {
    const e = await env({ configs: [config("vps")], machines: scripted() });
    await open(e, "vps", "s-api");
    expect(store.opened("vps")).toEqual({ "s-api": true });
  });
});

describe("a closed space", () => {
  it("says it was closed on the machine, with Back", async () => {
    const e = await env({ configs: [config("vps", { name: "mbp" })], machines: { vps: { doc: studioDoc() } } });
    const m = await open(e, "vps", "s-gone");
    expect(m.root.textContent).toContain("This space was closed on mbp");
    expect($(m.root, ".btn")!.getAttribute("href")).toBe("#/spaces");
  });
});
