// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { TerminalScreen, TEXT_PRESS_MS, type ViewFactory } from "../../src/ui/screens/Terminal";
import { TextSheet, screenLines, webPaneFor } from "../../src/ui/sheets/TextSheet";
import { $, $$, byText, click, mount } from "./render";
import { agentRecord, layoutDoc, makeServices, tick, until } from "./setup";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { toasts } from "../../src/ui/toasts";

const SCREEN = "see https://github.com/o/r/pull/412 and src/ui/App.tsx:12\nerror: build failed\n";

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});

let cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); closeAllSheets(); vi.restoreAllMocks(); });

const pasted: string[] = [];
const view: ViewFactory = () => ({
  write: (_b, drawn) => setTimeout(drawn, 0), reset() {}, fit: () => ({ cols: 60, rows: 20 }), appCursor: false,
  paste: (t) => { pasted.push(t); }, dispose() {}, visibleText: () => SCREEN,
});

const ptr = (el: Element, type: string, x = 10, y = 10) =>
  act(() => { el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { clientX: x, clientY: y, pointerId: 1, isPrimary: true })); });

async function open() {
  const env = makeServices({ vps: { terminals: [agentRecord("t1", "working", { turn: 1, seen: 1 })], doc: layoutDoc, setup: (p) => p.on("terminal.attach", () => ({ channel: 5, terminal: {}, automatic_input: true })) } });
  await until(() => env.services.machines.get("vps")!.state.status.kind === "connected", "connected");
  const m = await mount(env.services, <>
    <TerminalScreen machineId="vps" address="t1" back={{ name: "agents" }} createView={view} visibility={env.visibility} />
    <div id="sheet-host">{() => sheets.value.map((n, i) => <div key={i}>{n}</div>)}</div>
  </>);
  cleanup.push(m.unmount, () => env.services.machines.dispose());
  await until(() => !$(m.root, ".keybar button")?.hasAttribute("disabled"), "attached");
  return { ...env, ...m };
}

describe("screenLines", () => {
  it("is newest first, trimmed, without blanks or repeats", () => {
    expect(screenLines("a1\n\n  b2  \na1\nc3\n")).toEqual(["c3", "a1", "b2"]);
  });
});

describe("webPaneFor", () => {
  it("finds a web pane of the layout by its URL", () => {
    const layout = { spaces: [{ id: "s1", name: "x", tabs: [{ id: "tb", webs: [{ id: "w1", url: "http://localhost:3000/" }] }] }] } as any;
    expect(webPaneFor(layout, "vps", "http://localhost:3000")).toBe("#/w/vps/w1");
    expect(webPaneFor(layout, "vps", "https://example.com")).toBeUndefined();
  });
});

describe("terminal text sheet", () => {
  it("opens on a long-press of the output with URLs, paths and lines; not on a scroll", async () => {
    const { root } = await open();
    const body = $(root, ".term-body")!;
    await ptr(body, "pointerdown"); await ptr(body, "pointermove", 10, 60);
    await tick(TEXT_PRESS_MS + 80);
    expect(sheets.value.length).toBe(0);
    await ptr(body, "pointerdown");
    await tick(TEXT_PRESS_MS + 80);
    expect(sheets.value.length).toBe(1);
  });

  it("lists what the screen holds; Copy copies, Paste types into the prompt, Open goes to the browser", async () => {
    const env = makeServices({ vps: { terminals: [] } });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const onPaste = vi.fn();
    const m = await mount(env.services, <TextSheet text={SCREEN} machineId="vps" onPaste={onPaste} />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    const urlRow = $$(m.root, ".text-item").find((r) => r.textContent?.includes("github.com"))!;
    expect($$(m.root, "section h3").map((h) => h.textContent)).toEqual(["URLs", "Paths", "Lines", "Words"]);
    expect($$(m.root, "section[aria-label=Paths] .text-value")[0]!.textContent).toBe("src/ui/App.tsx:12");
    await click(byText(urlRow, "button", "Open"));
    expect(open).toHaveBeenCalledWith("https://github.com/o/r/pull/412", "_blank", "noopener,noreferrer");
    await click(byText(urlRow, "button", "Copy"));
    expect(env.clipboard.writeText).toHaveBeenCalledWith("https://github.com/o/r/pull/412");
    await until(() => toasts.value.some((t) => t.text === "Copied"), "toast");
    const pathRow = $$(m.root, ".text-item").find((r) => r.textContent?.includes("App.tsx"))!;
    await click(byText(pathRow, "button", "Paste"));
    expect(onPaste).toHaveBeenCalledWith("src/ui/App.tsx");
  });
});
