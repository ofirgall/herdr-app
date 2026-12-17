// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { Toasts } from "../../src/ui/components";
import { toast, toasts, TOAST_MS } from "../../src/ui/toasts";
import { $, $$, byText, click, mount } from "./render";
import { makeServices } from "./setup";

afterEach(() => { toasts.value = []; vi.useRealTimers(); });

async function view() {
  const s = makeServices({});
  const m = await mount(s.services, <Toasts />);
  return { ...m, done: async () => { await m.unmount(); s.services.machines.dispose(); } };
}

describe("toasts", () => {
  it("a normal toast goes after 4 s, in the polite region", async () => {
    vi.useFakeTimers();
    const v = await view();
    await act(() => { toast("Saved"); });
    expect($(v.root, "[aria-live=polite] .toast")!.textContent).toContain("Saved");
    await act(() => { vi.advanceTimersByTime(TOAST_MS - 1); });
    expect($$(v.root, ".toast").length).toBe(1);
    await act(() => { vi.advanceTimersByTime(2); });
    expect($$(v.root, ".toast").length).toBe(0);
    await v.done();
  });

  it("an error toast stays until its close button, in the assertive region", async () => {
    vi.useFakeTimers();
    const v = await view();
    await act(() => { toast("No Claude chat to fork here", { error: true }); });
    await act(() => { vi.advanceTimersByTime(60_000); });
    expect($(v.root, "[aria-live=assertive] .toast")!.textContent).toContain("No Claude chat to fork here");
    await click($(v.root, ".toast button[aria-label=Dismiss]"));
    expect($$(v.root, ".toast").length).toBe(0);
    await v.done();
  });

  it("its action runs once and dismisses the toast", async () => {
    const run = vi.fn();
    const v = await view();
    await act(() => { toast("Archived", { action: { label: "Undo", run } }); });
    await click(byText(v.root, ".toast button", "Undo"));
    expect(run).toHaveBeenCalledTimes(1);
    expect($$(v.root, ".toast").length).toBe(0);
    await v.done();
  });
});
