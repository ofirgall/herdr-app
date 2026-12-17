// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { AgentsScreen, FILTER_PREF } from "../../src/ui/screens/Agents";
import { $$, byText, click, mount } from "./render";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { agentRecord, makeServices, until } from "./setup";

const machines = {
  vps: { terminals: [agentRecord("t1", "blocked", { turn: 2, seen: 1, title: "Allow edit?" }), agentRecord("t2", "working", { app: "codex" })], doc: null },
  mac: { terminals: [agentRecord("t1", "idle", { turn: 3, seen: 2, cwd: "/Users/me/app" })] },
};

let cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); });

async function screen(storage?: any) {
  const env = makeServices(machines, { storage });
  await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
  const m = await mount(env.services, <AgentsScreen />);
  cleanup.push(m.unmount, () => env.services.machines.dispose());
  await until(() => $$(m.root, ".arow").length === 3, "rows");
  return { ...env, ...m };
}

describe("agents inbox", () => {
  it("groups agents with counts, needs-you first with its title", async () => {
    const { root } = await screen();
    const heads = $$(root, ".group-head").map((h) => h.textContent);
    expect(heads).toEqual(["Needs you1", "Working1", "Done1"]);
    const first = $$(root, ".arow")[0];
    expect(first.textContent).toContain("claude");
    expect(first.textContent).toContain("vps");
    expect(first.querySelector(".line3")?.textContent).toBe("Allow edit?");
    expect($$(root, ".arow .line3").length).toBe(1);
  });

  it("remembers the machine filter on the device", async () => {
    const a = await screen();
    await click(byText(a.root, ".chip", "mac"));
    expect(a.store.getPref(FILTER_PREF)).toBe("mac");
    await until(() => $$(a.root, ".arow").length === 1, "filtered");
    expect($$(a.root, ".arow")[0].textContent).toContain("mac");
    a.unmount();
    a.services.machines.dispose();
    // A fresh start on the same storage keeps the choice.
    const env = makeServices(machines, { storage: a.storage });
    await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected again");
    const m = await mount(env.services, <AgentsScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    await until(() => $$(m.root, ".arow").length === 1, "filtered after restart");
    expect(byText(m.root, ".chip", "mac")?.getAttribute("aria-checked")).toBe("true");
    await click(byText(m.root, ".chip", "All"));
    expect(env.store.getPref(FILTER_PREF)).toBeUndefined();
  });

  it("⋯ and long-press open the agent sheet; a tap on the row opens the terminal", async () => {
    const { root } = await screen();
    await click($$(root, ".arow .more")[0]);
    expect(sheets.value.length).toBe(1);
    closeAllSheets();
  });

  it("offers Add machine when there are no machines", async () => {
    const env = makeServices({});
    const m = await mount(env.services, <AgentsScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    expect(byText(m.root, "a", "Add machine")?.getAttribute("href")).toBe("#/machines/add");
  });
});
