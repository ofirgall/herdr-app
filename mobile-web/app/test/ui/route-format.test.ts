import { describe, expect, it } from "vitest";
import { hrefOf, parseRoute, terminalHref } from "../../src/ui/route";
import { ago, closedText, deviceName, statusText } from "../../src/ui/format";
import { machineLabel } from "../../src/ui/machine-status";
import { HostKeyChangedError, KeyNotAuthorizedError } from "../../src/ssh/ssh";

describe("routes", () => {
  it("parses every screen", () => {
    expect(parseRoute("")).toEqual({ name: "agents" });
    expect(parseRoute("#/")).toEqual({ name: "agents" });
    expect(parseRoute("#/spaces")).toEqual({ name: "spaces" });
    expect(parseRoute("#/new")).toEqual({ name: "new" });
    expect(parseRoute("#/machines")).toEqual({ name: "machines" });
    expect(parseRoute("#/machines/add")).toEqual({ name: "add-machine" });
    expect(parseRoute("#/t/vps/t3")).toEqual({ name: "terminal", machineId: "vps", address: "t3" });
    expect(parseRoute("#/nonsense/x")).toEqual({ name: "agents" });
  });

  it("keeps an address with a slash in one segment", () => {
    const h = terminalHref("m 1", "mac/t2");
    expect(h).toBe("#/t/m%201/mac%2Ft2");
    expect(parseRoute(h)).toEqual({ name: "terminal", machineId: "m 1", address: "mac/t2" });
  });

  it("round-trips", () => {
    for (const r of [{ name: "agents" }, { name: "spaces" }, { name: "new" }, { name: "machines" }, { name: "add-machine" }] as const) {
      expect(parseRoute(hrefOf(r))).toEqual(r);
    }
  });
});

describe("format", () => {
  it("time in state", () => {
    const now = 10_000_000;
    expect(ago(undefined, now)).toBe("");
    expect(ago(now - 12_000, now)).toBe("12s");
    expect(ago(now - 4 * 60_000, now)).toBe("4m");
    expect(ago(now - 3 * 3600_000, now)).toBe("3h");
    expect(ago(now - 3 * 86400_000, now)).toBe("3d");
  });

  it("why a stream closed", () => {
    expect(closedText({ exit_code: 1 })).toBe("exited with code 1");
    expect(closedText({ exit_code: 0 })).toBe("exited with code 0");
    expect(closedText({ signal: "SIGKILL" })).toBe("killed by signal SIGKILL");
    expect(closedText({ reason: "killed by the desktop" })).toBe("killed by the desktop");
    expect(closedText(null)).toBe("the program ended");
  });

  it("machine status text", () => {
    expect(statusText({ kind: "connected" }, "0.1.12")).toBe("Connected · core v0.1.12");
    expect(statusText({ kind: "connecting" })).toBe("Connecting…");
    expect(statusText({ kind: "unreachable", reason: "x" })).toBe("Unreachable");
    expect(statusText({ kind: "too-old", have: "0.1.5", need: "0.1.11" })).toBe("Core too old — needs v0.1.11");
    expect(statusText({ kind: "missing-core", message: "" })).toBe("herdr-core not installed");
    expect(machineLabel({ kind: "error", message: "x" }, undefined, new KeyNotAuthorizedError()).text).toBe("Key not authorized");
    const changed = machineLabel({ kind: "error", message: "x" }, undefined, new HostKeyChangedError("SHA256:a", "SHA256:b"));
    expect(changed.text).toBe("Host key changed");
    expect(changed.hostKeyChanged?.actual).toBe("SHA256:b");
    // A problem from before a successful connect doesn't count.
    expect(machineLabel({ kind: "connected" }, "0.1.12", new KeyNotAuthorizedError()).text).toBe("Connected · core v0.1.12");
  });

  it("device name for the key comment", () => {
    expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iphone");
    expect(deviceName("Mozilla/5.0 (Linux; Android 15; Pixel 9)")).toBe("android");
    expect(deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("browser");
  });
});
