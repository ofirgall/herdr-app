import { describe, expect, it } from "vitest";
import { formatStatus, parseArgs } from "../../src/cli.ts";
import type { CliContext, StartInfo } from "../../src/cli-types.ts";
import { State } from "../../src/state.ts";
import { serveOnStarted, serveWebFile } from "../../src/tailscale/serve.ts";
import { tmpHome } from "../helpers.ts";

describe("--web-port", () => {
  it("is parsed for start and run, in both spellings", () => {
    expect(parseArgs(["start", "--web-port", "9000"]).flags.webPort).toBe(9000);
    expect(parseArgs(["run", "--web-port=9001"]).flags.webPort).toBe(9001);
    expect(parseArgs(["start"]).flags.webPort).toBeUndefined();
    expect(parseArgs(["start", "--web-port", "9000"]).args).toEqual([]);
  });
});

describe("status", () => {
  const base = { version: "0", pid: 1, uptimeMs: 0, url: "https://mac.ts.net", port: 8077, core: { state: "connected" }, devices: 1, push: false, lastError: null };
  it("shows the web origin, or why it is off", () => {
    expect(formatStatus({ ...base, web: { available: true, origin: "https://mac.ts.net:8444", listenPort: 8078 } })).toContain("web origin: https://mac.ts.net:8444\n");
    const off = formatStatus({ ...base, web: { available: false, origin: null, reason: "https port 8444 already serves a proxy", listenPort: 8078 } });
    expect(off).toContain("web origin: off (https port 8444 already serves a proxy)\n");
    expect(off).not.toContain("web: {");
  });
});

describe("start hook", () => {
  const info = (): StartInfo => ({
    url: null, alreadyRunning: false,
    report: { allOk: true, ok: () => true, results: [{ id: "tailscale", title: "", ok: true, details: { binary: "/usr/bin/tailscale", dnsName: "mac.tail1234.ts.net." } }] } as unknown as StartInfo["report"],
  });
  const ctx = (status: unknown, calls: [string, unknown][]) => {
    let out = "";
    const state = new State({ dir: tmpHome() });
    state.ensure();
    const c = {
      io: { out: (t: string) => { out += t; }, err: (t: string) => { out += t; } }, state, port: 8077, webPort: 8444,
      runner: async (_cmd: string, args: string[]) => ({ code: 0, stdout: args[1] === "status" ? "{}" : "", stderr: "" }),
      call: async (cmd: string, a?: unknown) => { calls.push([cmd, a]); if (cmd === "status") return status; return undefined; },
    } as unknown as CliContext;
    return { c, state, get out() { return out; } };
  };

  it("publishes both entries and tells the host the web origin", async () => {
    const calls: [string, unknown][] = [];
    const x = ctx({ web: { listenPort: 8078 } }, calls);
    const r = await serveOnStarted(x.c, info(), { qr: () => {} });
    expect(r).toEqual({ url: "https://mac.tail1234.ts.net" });
    expect(calls).toContainEqual(["set-web", { origin: "https://mac.tail1234.ts.net:8444" }]);
    expect(serveWebFile(x.state).load()).toMatchObject({ port: 8444, target: "http://127.0.0.1:8078" });
  });

  it("an older host (no web listener) gets no web entry, and the person is told", async () => {
    const calls: [string, unknown][] = [];
    const x = ctx({}, calls);
    await serveOnStarted(x.c, info(), { qr: () => {} });
    expect(calls.map((c) => c[0])).toEqual(["status"]);
    expect(x.out).toContain("Web panes on the phone are off");
    expect(serveWebFile(x.state).load()).toBeNull();
  });
});
