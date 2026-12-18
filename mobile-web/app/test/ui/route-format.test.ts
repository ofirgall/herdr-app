import { describe, expect, it } from "vitest";
import { hrefOf, isTopLevel, parseRoute, terminalHref, type Route } from "../../src/ui/route";
import { ago, closedText, deviceName, statusText } from "../../src/ui/format";
import { machineLabel } from "../../src/ui/machine-status";
import { HostKeyChangedError, KeyNotAuthorizedError } from "../../src/ssh/ssh";

describe("routes", () => {
  it("parses every screen", () => {
    expect(parseRoute("")).toEqual({ name: "chats" });
    expect(parseRoute("#/")).toEqual({ name: "chats" });
    expect(parseRoute("#/chats")).toEqual({ name: "chats" });
    expect(parseRoute("#/inbox")).toEqual({ name: "agents" });
    expect(parseRoute("#/agents")).toEqual({ name: "agents" });
    expect(parseRoute("#/spaces")).toEqual({ name: "spaces" });
    expect(parseRoute("#/new")).toEqual({ name: "new" });
    expect(parseRoute("#/machines")).toEqual({ name: "machines" });
    expect(parseRoute("#/machines/add")).toEqual({ name: "add-machine" });
    expect(parseRoute("#/t/vps/t3")).toEqual({ name: "terminal", machineId: "vps", address: "t3" });
    expect(parseRoute("#/nonsense/x")).toEqual({ name: "chats" });
  });

  it("keeps an address with a slash in one segment", () => {
    const h = terminalHref("m 1", "mac/t2");
    expect(h).toBe("#/t/m%201/mac%2Ft2");
    expect(parseRoute(h)).toEqual({ name: "terminal", machineId: "m 1", address: "mac/t2" });
  });

  it("round-trips", () => {
    const routes: Route[] = [
      { name: "chats" }, { name: "agents" }, { name: "spaces" }, { name: "new" }, { name: "machines" }, { name: "add-machine" },
      { name: "welcome" }, { name: "pair" }, { name: "settings" },
      { name: "prs" }, { name: "search" }, { name: "arrange" }, { name: "new-space" },
      { name: "space", machineId: "host:mbp", spaceId: "mb-air/s 1" },
      { name: "tree", machineId: "host:mbp", spaceId: "s1" },
      { name: "chat", machineId: "host:mbp", id: "abc/def" },
      { name: "chat", machineId: "", id: "abc" },
      { name: "terminal", machineId: "m", address: "mac/t2" },
      { name: "web", machineId: "m", blockId: "b1" },
      { name: "conversation", machineId: "host:mbp", address: "mac/t2" },
      { name: "conversation", machineId: "m", address: "t3", ask: "a/1 x" },
      { name: "search", chats: true },
      { name: "search", chats: true, scope: { machine: "mb air", repos: ["/w/drift", "/w/a,b:c&d"], names: ["drift", "a b"] } },
    ];
    for (const r of routes) expect(parseRoute(hrefOf(r)), hrefOf(r)).toEqual(r);
  });

  it("the new routes have their hashes", () => {
    expect(hrefOf({ name: "prs" })).toBe("#/prs");
    expect(hrefOf({ name: "space", machineId: "m", spaceId: "s" })).toBe("#/space/m/s");
    expect(hrefOf({ name: "tree", machineId: "m", spaceId: "s" })).toBe("#/spaces/m/s");
    expect(parseRoute("#/chat/abc")).toEqual({ name: "chat", machineId: "", id: "abc" });
    expect(parseRoute("#/chat/m/abc")).toEqual({ name: "chat", machineId: "m", id: "abc" });
  });

  it("the card search scope rides on the Past chats route and is ignored when unusable", () => {
    const scope = { machine: "vps", repos: ["/w/drift"], names: ["drift"] };
    expect(hrefOf({ name: "search", chats: true, scope })).toBe(`#/search?chats=1&scope=${encodeURIComponent('["vps",["/w/drift"],["drift"]]')}`);
    expect(hrefOf({ name: "search", scope })).toBe("#/search"); // a scope needs Past chats
    for (const bad of ["x", "[]", '["vps",[],[]]', '["",["/w/a"],[]]', '[1,["/w/a"],[]]']) {
      expect(parseRoute(`#/search?chats=1&scope=${encodeURIComponent(bad)}`), bad).toEqual({ name: "search", chats: true });
    }
    expect(parseRoute("#/search?scope=%5B%22vps%22%2C%5B%22%2Fw%22%5D%2C%5B%5D%5D")).toEqual({ name: "search" });
  });

  it("the conversation route", () => {
    expect(hrefOf({ name: "conversation", machineId: "mbp", address: "t7" })).toBe("#/c/mbp/t7");
    expect(hrefOf({ name: "conversation", machineId: "mbp", address: "t7", ask: "q1" })).toBe("#/c/mbp/t7?ask=q1");
    expect(parseRoute("#/c/mbp/t7?ask=q1")).toEqual({ name: "conversation", machineId: "mbp", address: "t7", ask: "q1" });
    expect(parseRoute("#/c/mbp/t7?ask=")).toEqual({ name: "conversation", machineId: "mbp", address: "t7" });
    expect(parseRoute("/#/c/studio/mb-air%2Ft3".slice(1))).toEqual({ name: "conversation", machineId: "studio", address: "mb-air/t3" });
    expect(parseRoute("#/c/mbp")).toEqual({ name: "chats" });
    expect(isTopLevel({ name: "conversation", machineId: "m", address: "a" })).toBe(false);
  });

  it("push links: a remote address and the ask id arrive URL-encoded", () => {
    expect(parseRoute("#/c/studio/devbox%2Ft2?ask=a%2F1%20x")).toEqual({ name: "conversation", machineId: "studio", address: "devbox/t2", ask: "a/1 x" });
  });

  it("old links still open the same screens", () => {
    expect(parseRoute("#/t/mbp/t7")).toEqual({ name: "terminal", machineId: "mbp", address: "t7" });
    expect(parseRoute("#/w/mbp/b1")).toEqual({ name: "web", machineId: "mbp", blockId: "b1" });
    for (const [h, n] of [["#/", "chats"], ["#/inbox", "agents"], ["#/spaces", "spaces"], ["#/new", "new"], ["#/machines", "machines"], ["#/machines/add", "add-machine"], ["#/pair", "pair"], ["#/welcome", "welcome"], ["#/settings", "settings"]] as const) {
      expect(parseRoute(h).name, h).toBe(n);
    }
  });

  it("opens the URLs the host's notification kinds carry", () => {
    // command finished: the terminal; worktree ready: the Space screen (pending until adopted); failed: the Inbox.
    expect(parseRoute("/#/t/studio/mb-air%2Ft3".replace(/^\//, ""))).toEqual({ name: "terminal", machineId: "studio", address: "mb-air/t3" });
    expect(parseRoute("#/space/studio/s-new-1")).toEqual({ name: "space", machineId: "studio", spaceId: "s-new-1" });
    expect(parseRoute("#/inbox")).toEqual({ name: "agents" });
    expect(new URL("/#/space/studio/s-new-1", "https://phone.example/").hash).toBe("#/space/studio/s-new-1");
  });

  it("only the four tabs are top-level", () => {
    const top = (r: Route) => isTopLevel(r);
    expect([{ name: "agents" }, { name: "spaces" }, { name: "prs" }, { name: "search" }].every((r) => top(r as Route))).toBe(true);
    expect([{ name: "machines" }, { name: "new" }, { name: "arrange" }].some((r) => top(r as Route))).toBe(false);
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
