import { describe, expect, it } from "vitest";
import { idleReader } from "../../src/push/idle.ts";
import type { CommandRunner } from "../../src/runner.ts";

const runner = (answers: Record<string, { code: number | null; stdout: string }>): CommandRunner =>
  async (cmd) => ({ stderr: "", ...(answers[cmd] ?? { code: null, stdout: "", error: "ENOENT" }) });

describe("idle time", () => {
  it("macOS: HIDIdleTime in ns", async () => {
    const out = `+-o IOHIDSystem  <class IOHIDSystem>\n    | "HIDIdleTime" = 2512533083\n`;
    expect(await idleReader(runner({ ioreg: { code: 0, stdout: out } }), "darwin")()).toBe(2512);
  });
  it("Linux: xprintidle, else GNOME's idle monitor, else unknown", async () => {
    expect(await idleReader(runner({ xprintidle: { code: 0, stdout: "4300\n" } }), "linux")()).toBe(4300);
    expect(await idleReader(runner({ gdbus: { code: 0, stdout: "(uint64 9000,)\n" } }), "linux")()).toBe(9000);
    expect(await idleReader(runner({}), "linux")()).toBeNull();
  });
  it("unknown elsewhere or when ioreg fails", async () => {
    expect(await idleReader(runner({}), "darwin")()).toBeNull();
    expect(await idleReader(runner({}), "win32")()).toBeNull();
  });
});
