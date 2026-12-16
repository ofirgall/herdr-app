import { fsyncSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { State, StateError, stateHome } from "../src/state.ts";
import { tmpDir, tmpHome } from "./helpers.ts";

const mode = (p: string) => statSync(p).mode & 0o777;

describe("state folder", () => {
  it("HERDR_MOBILE_HOME overrides the default folder", () => {
    expect(stateHome({ HERDR_MOBILE_HOME: "/x/y" })).toBe("/x/y");
    expect(stateHome({}, "/home/u")).toBe("/home/u/.config/herdr-mobile");
  });

  it("creates the folder 700 and files 600", () => {
    const dir = tmpHome();
    const state = new State({ dir });
    const f = state.file("devices.json", { default: () => ({ devices: [] as string[] }) });
    f.save({ devices: ["a"] });
    expect(mode(dir)).toBe(0o700);
    expect(mode(f.path)).toBe(0o600);
    expect(f.load()).toEqual({ devices: ["a"] });
  });

  it("tightens a folder that was too open", () => {
    const dir = tmpDir();
    mkdirSync(join(dir, "s"), { mode: 0o755 });
    new State({ dir: join(dir, "s") }).ensure();
    expect(mode(join(dir, "s"))).toBe(0o700);
  });

  it("returns the default for a missing file and does not create it", () => {
    const dir = tmpHome();
    const f = new State({ dir }).file("settings.json", { default: () => ({ n: 1 }) });
    expect(f.load()).toEqual({ n: 1 });
    expect(() => readFileSync(f.path)).toThrow();
  });

  it("update loads, changes and saves", () => {
    const f = new State({ dir: tmpHome() }).file("notifier.json", { default: () => ({ n: 0 }) });
    f.update((c) => ({ n: c.n + 1 }));
    expect(f.update((c) => ({ n: c.n + 1 }))).toEqual({ n: 2 });
    expect(f.load()).toEqual({ n: 2 });
  });

  it("rejects names that are not plain json files", () => {
    const s = new State({ dir: tmpHome() });
    expect(() => s.file("../evil.json", { default: () => 1 })).toThrow();
    expect(() => s.file("x.txt", { default: () => 1 })).toThrow();
  });
});

describe("atomic writes", () => {
  it("a crash between the temp write and the rename leaves the old file intact", () => {
    const dir = tmpHome();
    const ok = new State({ dir }).file("vapid.json", { default: () => ({ v: 0 }) });
    ok.save({ v: 1 });
    const crashing = new State({
      dir,
      fs: { renameSync: () => { throw new Error("power cut"); } },
    }).file("vapid.json", { default: () => ({ v: 0 }) });
    expect(() => crashing.save({ v: 2 })).toThrow("power cut");
    expect(ok.load()).toEqual({ v: 1 });
    expect(readdirSync(dir).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  it("a real crash leaves a temp file that load ignores", () => {
    const dir = tmpHome();
    const state = new State({ dir });
    const f = state.file("serve.json", { default: () => ({ v: 0 }) });
    f.save({ v: 1 });
    writeFileSync(join(dir, ".serve.json.123.dead.tmp"), '{"v": 2');
    expect(f.load()).toEqual({ v: 1 });
  });

  it("writes to a temp file in the same folder and fsyncs before the rename", () => {
    const dir = tmpHome();
    const order: string[] = [];
    const f = new State({
      dir,
      fs: {
        fsyncSync: (fd: number) => { order.push("fsync"); fsyncSync(fd); },
        renameSync: (a: any, b: any) => { order.push(`rename ${a.startsWith(dir) && a.endsWith(".tmp")}`); renameSync(a, b); },
      },
    }).file("settings.json", { default: () => ({}) });
    f.save({ a: 1 });
    expect(order).toEqual(["fsync", "rename true"]);
  });
});

describe("corrupt files", () => {
  it("fail loudly and are not replaced by update", () => {
    const dir = tmpHome();
    const state = new State({ dir });
    state.ensure();
    const f = state.file("devices.json", { default: () => ({ devices: [] }) });
    writeFileSync(f.path, "{not json");
    expect(() => f.load()).toThrow(StateError);
    expect(() => f.load()).toThrow(/not valid JSON/);
    expect(() => f.update((c) => c)).toThrow(StateError);
    expect(readFileSync(f.path, "utf8")).toBe("{not json");
  });

  it("a wrong shape is a StateError too", () => {
    const state = new State({ dir: tmpHome() });
    const f = state.file("devices.json", {
      default: () => [] as string[],
      validate: (r) => { if (!Array.isArray(r)) throw new Error("expected an array"); return r as string[]; },
    });
    f.save({ no: 1 } as any);
    expect(() => f.load()).toThrow(/unexpected shape \(expected an array\)/);
  });
});
