import { describe, expect, it, vi } from "vitest";
import { createSwipe, SWIPE_THRESHOLD } from "../../src/ui/swipe";

const ev = (x: number, y: number, extra: object = {}) => ({ clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0, currentTarget: null, ...extra }) as unknown as PointerEvent;

function setup(o: { can?: (d: string) => boolean; reduced?: boolean } = {}) {
  const fire = vi.fn(), start = vi.fn(), offset = vi.fn();
  const s = createSwipe({ can: (o.can ?? (() => true)) as any, fire, onStart: start, onOffset: offset, reduced: () => !!o.reduced });
  return { s, fire, start, offset };
}

describe("swipe gesture", () => {
  it("fires left and right past the 64 px threshold and cancels the long-press", () => {
    const a = setup();
    a.s.onPointerDown(ev(200, 100)); a.s.onPointerMove(ev(150, 102)); a.s.onPointerMove(ev(130, 102)); a.s.onPointerUp(ev(130, 102));
    expect(a.fire).toHaveBeenCalledWith("left");
    expect(a.start).toHaveBeenCalledTimes(1);
    expect(a.s.consumed()).toBe(true);
    expect(a.s.consumed()).toBe(false);
    const b = setup();
    b.s.onPointerDown(ev(100, 100)); b.s.onPointerMove(ev(150, 100)); b.s.onPointerUp(ev(170, 100));
    expect(b.fire).toHaveBeenCalledWith("right");
    expect(SWIPE_THRESHOLD).toBe(64);
  });

  it("does nothing under the threshold, and the row settles back", () => {
    const a = setup();
    a.s.onPointerDown(ev(100, 100)); a.s.onPointerMove(ev(140, 100)); a.s.onPointerUp(ev(140, 100));
    expect(a.fire).not.toHaveBeenCalled();
    expect(a.offset).toHaveBeenLastCalledWith(0);
  });

  it("leaves a vertical move to the scroll: no offset, no fire, even if it drifts sideways later", () => {
    const a = setup();
    a.s.onPointerDown(ev(100, 100)); a.s.onPointerMove(ev(104, 130)); a.s.onPointerMove(ev(200, 150)); a.s.onPointerUp(ev(200, 150));
    expect(a.fire).not.toHaveBeenCalled();
    expect(a.offset).not.toHaveBeenCalled();
    expect(a.start).toHaveBeenCalledTimes(1);
  });

  it("a tap (no move) is not a swipe and its click is not swallowed", () => {
    const a = setup();
    a.s.onPointerDown(ev(100, 100)); a.s.onPointerUp(ev(100, 100));
    expect(a.fire).not.toHaveBeenCalled();
    expect(a.start).not.toHaveBeenCalled();
    expect(a.s.consumed()).toBe(false);
  });

  it("a cancelled pointer (the browser scrolled) fires nothing", () => {
    const a = setup();
    a.s.onPointerDown(ev(100, 100)); a.s.onPointerMove(ev(200, 100)); a.s.onPointerCancel(ev(200, 100));
    expect(a.fire).not.toHaveBeenCalled();
  });

  it("ignores a direction that does nothing", () => {
    const a = setup({ can: (d) => d === "left" });
    a.s.onPointerDown(ev(100, 100)); a.s.onPointerMove(ev(200, 100)); a.s.onPointerUp(ev(200, 100));
    expect(a.fire).not.toHaveBeenCalled();
    expect(a.offset).not.toHaveBeenCalledWith(expect.toSatisfy((n: number) => n > 0));
  });

  it("under reduced motion the row never moves but the action still fires", () => {
    const a = setup({ reduced: true });
    a.s.onPointerDown(ev(200, 100)); a.s.onPointerMove(ev(100, 100)); a.s.onPointerUp(ev(100, 100));
    expect(a.offset).not.toHaveBeenCalled();
    expect(a.fire).toHaveBeenCalledWith("left");
  });

  it("ignores a second finger", () => {
    const a = setup();
    a.s.onPointerDown(ev(100, 100, { isPrimary: false })); a.s.onPointerMove(ev(200, 100)); a.s.onPointerUp(ev(200, 100));
    expect(a.fire).not.toHaveBeenCalled();
  });
});
