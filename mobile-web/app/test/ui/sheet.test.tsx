// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { Copyable, Sheet, SHEET_DRAG_PX, Toasts } from "../../src/ui/components";
import { closeAllSheets, closeSheet, openSheet, sheets } from "../../src/ui/sheets";
import { App } from "../../src/ui/App";
import { render } from "preact";
import { $, $$, click, mount } from "./render";
import { makeServices } from "./setup";

let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); closeAllSheets(); vi.useRealTimers(); history.replaceState(null, "", "#/"); });

const key = (k: string) => act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });

async function host(ui: any) {
  const s = makeServices({});
  const m = await mount(s.services, ui);
  cleanup.push(m.unmount, () => s.services.machines.dispose());
  return { ...s, ...m };
}

describe("Sheet", () => {
  it("closes on Escape and on a scrim tap, not on a tap inside", async () => {
    const onClose = vi.fn();
    const { root } = await host(<Sheet label="x" onClose={onClose}><p>hi</p></Sheet>);
    await click($(root, ".sheet p"));
    expect(onClose).not.toHaveBeenCalled();
    await key("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
    await click($(root, ".scrim"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("closes on a pull of the grabber over 80 px, springs back under it", async () => {
    const onClose = vi.fn();
    const { root } = await host(<Sheet label="x" onClose={onClose}>hi</Sheet>);
    const g = $(root, ".grabber")!;
    const ptr = (type: string, y: number) => act(() => { g.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { clientY: y, pointerId: 1 })); });
    await ptr("pointerdown", 100); await ptr("pointermove", 100 + SHEET_DRAG_PX - 10); await ptr("pointerup", 0);
    expect(onClose).not.toHaveBeenCalled();
    await ptr("pointerdown", 100); await ptr("pointermove", 100 + SHEET_DRAG_PX + 10); await ptr("pointerup", 0);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("moves focus in and gives it back", async () => {
    const btn = document.createElement("button");
    document.body.append(btn);
    btn.focus();
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => { render(<Sheet label="x">hi</Sheet>, root); });
    expect(document.activeElement).toBe($(root, ".sheet"));
    await act(() => { render(null, root); });
    expect(document.activeElement).toBe(btn);
    root.remove(); btn.remove();
  });

  it("a sheet opened from a sheet closes back to the first", async () => {
    const s = makeServices({});
    const root = document.createElement("div");
    document.body.append(root);
    history.replaceState(null, "", "#/machines");
    await act(() => { render(<App services={s.services} createView={() => null as any} />, root); });
    cleanup.push(() => act(() => { render(null, root); root.remove(); }), () => s.services.machines.dispose());
    const mk = (name: string) => <Sheet label={name} onClose={closeSheet}><h2>{name}</h2></Sheet>;
    await act(() => { openSheet(mk("first")); });
    await act(() => { openSheet(mk("second")); });
    expect($$(root, ".sheet h2").map((e) => e.textContent)).toEqual(["second"]);
    await key("Escape");
    expect($$(root, ".sheet h2").map((e) => e.textContent)).toEqual(["first"]);
    await key("Escape");
    expect(sheets.value).toEqual([]);
    expect($(root, ".sheet")).toBeNull();
  });
});

describe("Copyable", () => {
  it("writes the clipboard and toasts Copied", async () => {
    const { root, clipboard } = await host(<><Copyable value="feat/x" /><Toasts /></>);
    await click($(root, ".copyable"));
    await act(async () => { await Promise.resolve(); });
    expect(clipboard.writeText).toHaveBeenCalledWith("feat/x");
    expect($(root, ".toast")!.textContent).toContain("Copied");
  });
});
