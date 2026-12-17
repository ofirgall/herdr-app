import { describe, expect, it } from "vitest";
import { PhoneLayoutStore } from "../../src/layout-overrides/store";
import { OVERRIDES_KEY, isPhoneGroup, type Op } from "../../src/layout-overrides/types";
import type { KeyValueStorage } from "../../src/core/machines";

class Mem implements KeyValueStorage {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

const pin: Op = { kind: "pin", space: "s1" };

describe("PhoneLayoutStore", () => {
  it("survives a reload", () => {
    const mem = new Mem();
    const a = new PhoneLayoutStore(mem);
    a.add("m1", pin);
    a.add("m1>mb", { kind: "setGroup", space: "mb/s2", group: null });
    a.setFolded("m1", "g1", true);
    a.markOpened("m1", "s9");
    const b = new PhoneLayoutStore(mem);
    expect(b.ops("m1")).toEqual([pin]);
    expect(b.ops("m1>mb")).toEqual([{ kind: "setGroup", space: "mb/s2", group: null }]);
    expect(b.isFolded("m1", "g1")).toBe(true);
    expect(b.opened("m1")).toEqual({ s9: true });
    expect(mem.data.has(OVERRIDES_KEY)).toBe(true);
  });

  it("keeps one change per kind and target, the later one last", () => {
    const s = new PhoneLayoutStore(new Mem());
    s.add("m", { kind: "move", space: "a", after: "b" });
    s.add("m", pin);
    s.add("m", { kind: "move", space: "a", after: null });
    expect(s.ops("m")).toEqual([pin, { kind: "move", space: "a", after: null }]);
    // pin and unpin replace each other
    s.add("m", { kind: "unpin", space: "s1" });
    expect(s.ops("m").map((o) => o.kind)).toEqual(["move", "unpin"]);
    // a space and a group with the same id are different targets
    s.add("m", { kind: "minimize", target: "x", of: "space" });
    s.add("m", { kind: "minimize", target: "x", of: "group" });
    expect(s.count("m")).toBe(4);
  });

  it("a restore of a phone minimize removes both changes", () => {
    const mem = new Mem();
    const s = new PhoneLayoutStore(mem);
    s.add("m", pin);
    s.add("m", { kind: "minimize", target: "x", of: "space" });
    s.add("m", { kind: "minimize", target: "x", of: "group" });
    s.add("m", { kind: "restore", target: "x", of: "space" });
    // only the space's pair is gone; the group of the same id and the pin stay
    expect(s.ops("m")).toEqual([pin, { kind: "minimize", target: "x", of: "group" }]);
    s.add("m", { kind: "restore", target: "x", of: "group" });
    s.add("m", { kind: "unpin", space: "s1" });
    s.remove("m", 0);
    expect(s.count("m")).toBe(0);
    expect(s.total()).toBe(0);
    expect(mem.data.has(OVERRIDES_KEY)).toBe(false);
  });

  it("a restore of a computer-minimized item stays a change", () => {
    const s = new PhoneLayoutStore(new Mem());
    s.add("m", { kind: "restore", target: "x", of: "space" });
    expect(s.ops("m")).toEqual([{ kind: "restore", target: "x", of: "space" }]);
    // minimizing it again replaces the restore (it is a change again)
    s.add("m", { kind: "minimize", target: "x", of: "space" });
    expect(s.ops("m")).toEqual([{ kind: "minimize", target: "x", of: "space" }]);
  });

  it("keeps the same array until the scope changes", () => {
    const s = new PhoneLayoutStore(new Mem());
    s.add("m", pin);
    const a = s.ops("m");
    s.add("n", pin);
    s.setFolded("m", "g", true);
    expect(s.ops("m")).toBe(a);
    s.add("m", { kind: "pin", space: "s2" });
    expect(s.ops("m")).not.toBe(a);
  });

  it("removes one change, and resets a scope", () => {
    const s = new PhoneLayoutStore(new Mem());
    s.add("m", pin);
    s.add("m", { kind: "unpin", space: "s2" });
    s.add("m", { kind: "move", space: "s3", after: null });
    s.remove("m", 1);
    expect(s.ops("m").map((o) => o.kind)).toEqual(["pin", "move"]);
    s.remove("m", 9);
    expect(s.count("m")).toBe(2);
    s.setFolded("m", "g", true);
    s.reset("m");
    expect(s.count("m")).toBe(0);
    expect(s.isFolded("m", "g")).toBe(true);
  });

  it("does not count folding as a change", () => {
    const s = new PhoneLayoutStore(new Mem());
    s.setFolded("m", "g", true);
    expect(s.count("m")).toBe(0);
    expect(s.total()).toBe(0);
    s.setFolded("m", "g", false);
    expect(s.scopes()).toEqual([]);
  });

  it("deletes a phone group with what refers to it", () => {
    const s = new PhoneLayoutStore(new Mem());
    const g = "p:abc";
    expect(isPhoneGroup(g)).toBe(true);
    s.add("m", { kind: "newGroup", id: g, name: "Later", after: null });
    s.add("m", { kind: "newGroup", id: "p:two", name: "Two", after: g });
    s.add("m", { kind: "renameGroup", group: g, name: "Later 2" });
    s.add("m", { kind: "setGroup", space: "s1", group: g });
    s.add("m", { kind: "deleteGroup", group: g });
    expect(s.ops("m")).toEqual([
      { kind: "newGroup", id: "p:two", name: "Two", after: null },
      { kind: "setGroup", space: "s1", group: null },
    ]);
  });

  it("stores a delete of a computer group", () => {
    const s = new PhoneLayoutStore(new Mem());
    s.add("m", { kind: "deleteGroup", group: "g-1" });
    expect(s.ops("m")).toEqual([{ kind: "deleteGroup", group: "g-1" }]);
  });

  it("drops given changes by content (pruning)", () => {
    const s = new PhoneLayoutStore(new Mem());
    s.add("m", pin);
    s.add("m", { kind: "move", space: "a", after: null });
    s.drop("m", [{ kind: "move", space: "a", after: null }]);
    expect(s.ops("m")).toEqual([pin]);
  });

  it("forgets a machine and the machines reached through it", () => {
    const mem = new Mem();
    const s = new PhoneLayoutStore(mem);
    s.add("m1", pin);
    s.add("m1>mb", pin);
    s.add("m2", pin);
    s.forget("m1");
    expect(s.scopes()).toEqual(["m2"]);
    s.add("m3", pin);
    s.retain(["m3"]);
    expect(s.scopes()).toEqual(["m3"]);
    expect(new PhoneLayoutStore(mem).scopes()).toEqual(["m3"]);
  });

  it("resets every change of a machine, or of all", () => {
    const s = new PhoneLayoutStore(new Mem());
    s.add("m1", pin);
    s.add("m1>mb", pin);
    s.add("m2", pin);
    expect(s.total("m1")).toBe(2);
    s.resetAll("m1");
    expect(s.total()).toBe(1);
    s.resetAll();
    expect(s.total()).toBe(0);
  });

  it("notifies subscribers once per change", () => {
    const s = new PhoneLayoutStore(new Mem());
    let n = 0;
    const off = s.subscribe(() => n++);
    s.add("m", pin);
    s.add("m", { kind: "unpin", space: "s1" });
    s.add("m", { kind: "unpin", space: "s1" }); // same change again: nothing to tell
    expect(n).toBe(2);
    off();
    s.reset("m");
    expect(n).toBe(2);
  });

  it("ignores damaged or newer entries and unreadable storage", () => {
    const mem = new Mem();
    mem.setItem(OVERRIDES_KEY, JSON.stringify({ m: { ops: [pin, { kind: "teleport" }, { kind: "move", space: 3 }, null], folds: { a: true, b: 1 } }, bad: 4 }));
    const s = new PhoneLayoutStore(mem);
    expect(s.ops("m")).toEqual([pin]);
    expect(s.folds("m")).toEqual({ a: true });
    mem.setItem(OVERRIDES_KEY, "{nope");
    expect(new PhoneLayoutStore(mem).scopes()).toEqual([]);
    expect(new PhoneLayoutStore(null).count("m")).toBe(0);
  });
});
