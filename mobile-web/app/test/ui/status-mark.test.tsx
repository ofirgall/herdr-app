// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { render } from "preact";
import { StatusMark } from "../../src/ui/components";
import { SAND, sandFrame } from "../../src/ui/anim";

function motion(on: boolean) {
  (window as any).matchMedia = (q: string) => ({ matches: on && q.includes("no-preference"), media: q, addEventListener() {}, removeEventListener() {} });
}
afterEach(() => { delete (window as any).matchMedia; vi.useRealTimers(); vi.restoreAllMocks(); });

async function mark(group: any, seed?: string) {
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => { render(<StatusMark group={group} seed={seed} />, root); });
  return { el: root.querySelector(".mark") as HTMLElement, done: () => act(() => { render(null, root); root.remove(); }) };
}

describe("StatusMark", () => {
  it("draws each group by shape with its label", async () => {
    const shapes: [string, string, (e: HTMLElement) => boolean][] = [
      ["needs-you", "needs you", (e) => !!e.querySelector(".pulse")],
      ["done", "done", (e) => !!e.querySelector("svg circle[fill=currentColor]")],
      ["idle", "idle", (e) => !!e.querySelector("svg circle[fill=none]")],
      ["plain", "terminal", (e) => e.textContent === "›_"],
      ["working", "working", (e) => SAND.includes(e.textContent!)],
    ];
    for (const [g, label, ok] of shapes) {
      const m = await mark(g);
      expect(m.el.getAttribute("role")).toBe("img");
      expect(m.el.getAttribute("aria-label")).toBe(label);
      expect(m.el.classList.contains(g)).toBe(true);
      expect(ok(m.el), g).toBe(true);
      await m.done();
    }
  });

  it("with reduced motion shows ⣶ and registers no interval", async () => {
    motion(false);
    const spy = vi.spyOn(globalThis, "setInterval");
    const m = await mark("working", "t1");
    expect(m.el.textContent).toBe("⣶");
    expect(spy).not.toHaveBeenCalled();
    await m.done();
  });

  it("animates from one shared timer, offset by the seed", async () => {
    motion(true);
    vi.useFakeTimers();
    const spy = vi.spyOn(globalThis, "setInterval");
    const a = await mark("working", "a");
    const b = await mark("working", "b");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(a.el.textContent).toBe(sandFrame(0, "a"));
    expect(b.el.textContent).toBe(sandFrame(0, "b"));
    await act(() => { vi.advanceTimersByTime(80); });
    expect(a.el.textContent).toBe(sandFrame(1, "a"));
    await a.done(); await b.done();
    expect(vi.getTimerCount()).toBe(0);
  });
});
