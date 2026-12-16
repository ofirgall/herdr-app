// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { SpacesScreen } from "../../src/ui/screens/Spaces";
import { $, $$, byText, click, mount, typeInto } from "./render";
import { agentRecord, makeServices, until } from "./setup";

let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); });

const doc = {
  spaces: [
    { id: "s-api", name: "api", folder: "/home/me/code/api", tabs: [
      { id: "c1", name: "work", root: { id: "r", type: "row", children: [
        { id: "p1", type: "block", content: { terminal: "t1" } },
        { id: "p2", type: "block", content: { terminal: "t2" } },
      ] } },
    ] },
  ],
};

describe("spaces", () => {
  it("lists spaces, expands to tabs and terminals with status, links to the terminal, and never writes the layout", async () => {
    const env = makeServices({
      vps: { doc, terminals: [agentRecord("t1", "blocked", { turn: 1 }), { address: "t2", state: "live", title: "npm run dev", argv: ["npm", "run", "dev"] }] },
      empty: { doc: null },
    });
    await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
    const m = await mount(env.services, <SpacesScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    const head = $(m.root, ".space-head")!;
    expect(head.textContent).toContain("api");
    expect(head.textContent).toContain("1 tab");
    expect(head.querySelector(".mark")?.classList.contains("needs-you")).toBe(true);
    await click(head);
    const rows = $$(m.root, ".term-row");
    expect(rows.map((r) => r.querySelector(".label")?.textContent)).toEqual(["claude", "npm run dev"]);
    expect(rows[0].querySelector(".mark")?.classList.contains("needs-you")).toBe(true);
    expect(rows[1].querySelector(".mark")?.classList.contains("plain")).toBe(true);
    expect(rows[1].getAttribute("href")).toBe("#/t/vps/t2");
    await click(byText(m.root, ".chip", "empty"));
    expect(m.root.textContent).toContain("No spaces on this machine yet");
    for (const p of env.peers.values()) expect(p.methods()).not.toContain("doc.set");
  });
});

describe("find in spaces", () => {
  const two = {
    spaces: [
      doc.spaces[0],
      { id: "s-web", name: "site", folder: "/home/me/code/site", tabs: [
        { id: "c2", name: "preview", root: { id: "b", type: "block", content: { mod: "@web", props: { url: "http://127.0.0.1:5174/d/notes" } } } },
        { id: "c3", name: "shell", root: { id: "b2", type: "block", content: { terminal: "t3" } } },
      ] },
    ],
  };
  async function screen() {
    const env = makeServices({
      vps: { doc: two, terminals: [agentRecord("t1", "blocked", { turn: 1 }), { address: "t2", state: "live", title: "npm run dev", argv: ["npm", "run", "dev"] }, { address: "t3", state: "live", title: "zsh", argv: ["zsh"] }] },
    });
    await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
    const m = await mount(env.services, <SpacesScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    return m;
  }
  const find = async (root: HTMLElement, q: string) => typeInto($(root, "input.find"), q);
  const names = (root: HTMLElement) => $$(root, ".space-head .name").map((e) => e.firstChild?.textContent);
  const labels = (root: HTMLElement) => $$(root, ".term-row .label").map((e) => e.firstChild?.textContent);

  it("a terminal's title finds its space, opened, with only that terminal", async () => {
    const m = await screen();
    await find(m.root, "npm dev");
    expect(names(m.root)).toEqual(["api"]);
    expect(labels(m.root)).toEqual(["npm run dev"]);
  });

  it("a space name or folder shows the whole space; a tab name its whole tab; a web pane by its address", async () => {
    const m = await screen();
    await find(m.root, "code/site");
    expect(names(m.root)).toEqual(["site"]);
    expect(labels(m.root)).toEqual(["127.0.0.1:5174", "zsh"]);
    await find(m.root, "shell");
    expect(labels(m.root)).toEqual(["zsh"]);
    await find(m.root, "5174");
    expect(labels(m.root)).toEqual(["127.0.0.1:5174"]);
  });

  it("says when nothing matches, and clearing shows every space again", async () => {
    const m = await screen();
    await find(m.root, "nope");
    expect(m.root.textContent).toContain("Nothing matches “nope”");
    await find(m.root, "");
    expect(names(m.root)).toEqual(["api", "site"]);
  });
});
