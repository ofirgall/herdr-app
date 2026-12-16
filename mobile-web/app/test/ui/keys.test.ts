import { describe, expect, it, vi } from "vitest";
import { CtrlLatch, barKeyBytes, ctrlChar, quickReplyBytes, QUICK_REPLIES } from "../../src/ui/keys";

describe("sticky ctrl", () => {
  it("Ctrl then d sends 0x04, then turns off", () => {
    const changes: boolean[] = [];
    const ctrl = new CtrlLatch((on) => changes.push(on));
    ctrl.toggle();
    expect(ctrl.latched).toBe(true);
    expect(ctrl.apply("d")).toBe("\x04");
    expect(ctrl.latched).toBe(false);
    expect(ctrl.apply("d")).toBe("d");
    expect(changes).toEqual([true, false]);
  });

  it("applies to the first character only", () => {
    const ctrl = new CtrlLatch();
    ctrl.set(true);
    expect(ctrl.apply("cd")).toBe("\x03d");
  });

  it("maps letters, symbols, space and ?", () => {
    expect(ctrlChar("a")).toBe("\x01");
    expect(ctrlChar("C")).toBe("\x03");
    expect(ctrlChar("[")).toBe("\x1b");
    expect(ctrlChar("@")).toBe("\x00");
    expect(ctrlChar(" ")).toBe("\x00");
    expect(ctrlChar("?")).toBe("\x7f");
    expect(ctrlChar("1")).toBe("1");
  });

  it("a bar key turns it off; arrows get the Ctrl modifier", () => {
    const ctrl = new CtrlLatch();
    ctrl.set(true);
    expect(ctrl.barKey("left")).toBe("\x1b[1;5D");
    expect(ctrl.latched).toBe(false);
    ctrl.set(true);
    expect(ctrl.barKey("esc")).toBe("\x1b");
    expect(ctrl.latched).toBe(false);
  });

  it("toggling twice turns it off without sending", () => {
    const cb = vi.fn();
    const ctrl = new CtrlLatch(cb);
    ctrl.toggle();
    ctrl.toggle();
    expect(ctrl.latched).toBe(false);
    expect(cb.mock.calls).toEqual([[true], [false]]);
  });
});

describe("bar keys", () => {
  it("sends the terminal's bytes", () => {
    expect(barKeyBytes("esc")).toBe("\x1b");
    expect(barKeyBytes("tab")).toBe("\t");
    expect(barKeyBytes("ctrl-c")).toBe("\x03");
    expect(barKeyBytes("up")).toBe("\x1b[A");
    expect(barKeyBytes("down")).toBe("\x1b[B");
    expect(barKeyBytes("right")).toBe("\x1b[C");
    expect(barKeyBytes("left")).toBe("\x1b[D");
  });

  it("uses application cursor keys when the program asked", () => {
    expect(barKeyBytes("up", { appCursor: true })).toBe("\x1bOA");
  });
});

describe("quick replies", () => {
  it("are y, n and continue, each followed by Return", () => {
    expect([...QUICK_REPLIES]).toEqual(["y", "n", "continue"]);
    expect(QUICK_REPLIES.map(quickReplyBytes)).toEqual(["y\r", "n\r", "continue\r"]);
  });
});
