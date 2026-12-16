import { appendFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { formatChecks } from "../src/checks.ts";
import { main, formatDuration, formatStatus, parseArgs } from "../src/cli.ts";
import type { CliHooks, CliIo } from "../src/cli-types.ts";
import { controlAlive } from "../src/control.ts";
import { lastLines, tailLog } from "../src/logs.ts";
import { State } from "../src/state.ts";
import { fakeCore, fakeRunner, makeDist, tmpDir, tmpHome } from "./helpers.ts";

function io(answers: string[] = []): CliIo & { outText: string; errText: string } {
  const o = { outText: "", errText: "", out(t: string) { o.outText += t; }, err(t: string) { o.errText += t; }, async readLine(p: string) { o.outText += p; return answers.shift() ?? null; } };
  return o;
}

describe("argument parsing", () => {
  it("splits command, positional args and flags", () => {
    expect(parseArgs(["logs", "-f", "-n", "5"])).toMatchObject({ command: "logs", flags: { follow: true, lines: 5 } });
    expect(parseArgs(["start", "--port=9000", "--service"])).toMatchObject({ command: "start", flags: { port: 9000, service: true } });
    expect(parseArgs(["revoke", "abc", "--json"])).toMatchObject({ command: "revoke", args: ["abc"], flags: { json: true } });
  });
  it("formats durations", () => {
    expect([formatDuration(5000), formatDuration(125000), formatDuration(3 * 3600e3 + 120e3)]).toEqual(["5s", "2m 5s", "3h 2m"]);
  });
  it("prints usage for no command, exit 2 for an unknown one", async () => {
    const a = io();
    expect(await main([], { io: a })).toBe(0);
    expect(a.outText).toContain("status");
    expect(await main(["bogus"], { io: io() })).toBe(2);
  });
});

describe("status text", () => {
  it("shows the fixed fields and any extra module fields", () => {
    const t = formatStatus({ version: "0.0.0", pid: 1, uptimeMs: 65000, url: null, port: 8077, core: { state: "connected", version: "0.1.12", error: null }, devices: 2, push: true, lastError: null, tailscale: "serving" });
    expect(t).toContain("up 1m 5s");
    expect(t).toContain("URL: not published (local http://127.0.0.1:8077)");
    expect(t).toContain("core: connected, herdr-core 0.1.12");
    expect(t).toContain("paired devices: 2");
    expect(t).toContain("push: on");
    expect(t).toContain("last error: none");
    expect(t).toContain("tailscale: serving");
  });
});

describe("logs", () => {
  it("lastLines keeps the end", () => {
    expect(lastLines("a\nb\nc\n", 2)).toBe("b\nc\n");
  });
  it("prints the tail, and with follow prints appended lines until aborted", async () => {
    const f = `${tmpDir()}/host.log`;
    writeFileSync(f, "one\ntwo\nthree\n");
    let out = "";
    await tailLog(f, { lines: 2, follow: false, out: (s) => { out += s; } });
    expect(out).toBe("two\nthree\n");
    out = "";
    const abort = new AbortController();
    const done = tailLog(f, { lines: 1, follow: true, out: (s) => { out += s; }, signal: abort.signal, pollMs: 20 });
    await new Promise((r) => setTimeout(r, 60));
    appendFileSync(f, "four\n");
    await new Promise((r) => setTimeout(r, 120));
    abort.abort();
    await done;
    expect(out).toBe("three\nfour\n");
  });
  it("says so when there is no log", async () => {
    let out = "";
    await tailLog(`${tmpDir()}/nope.log`, { lines: 5, follow: false, out: (s) => { out += s; } });
    expect(out).toContain("no log yet");
  });
});

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s.address() as { port: number }).port;
  await new Promise((r) => s.close(r));
  return port;
}

describe("start, status, logs, stop with a real background process", () => {
  it("runs the whole lifecycle", async () => {
    const home = tmpHome();
    const dist = makeDist();
    const port = await freePort();
    const tsx = createRequire(import.meta.url).resolve("tsx/cli");
    const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
    const env = { ...process.env, HERDR_MOBILE_HOME: home, HERDR_MOBILE_DIST: dist, HERDR_MOBILE_HC: "/nonexistent/herdr-test-hc" };
    const events: string[] = [];
    const hooks: CliHooks = {
      onStarted: [async (_c, info) => { events.push(`started ${info.alreadyRunning} ${info.report.allOk}`); return { url: "https://mac.test.ts.net" }; }],
      onStopping: [async () => { events.push("stopping"); }],
    };
    const deps = {
      env, hooks, dist,
      state: new State({ env }),
      runner: fakeRunner({}),
      coreTransport: () => fakeCore().connect(),
      runCommand: { cmd: process.execPath, args: [tsx, cli, "run"] },
      startTimeoutMs: 30000,
    };
    const socket = `${home}/control.sock`;
    try {
      const start = io();
      expect(await main(["start", "--port", String(port)], { ...deps, io: start })).toBe(0);
      expect(start.outText).toContain("Checks:");
      expect(start.outText).toContain("FAIL"); // fake runner has no tailscale
      expect(start.outText).toContain("herdr-mobile is running at https://mac.test.ts.net");
      expect(events).toEqual(["started false false"]);

      expect((await fetch(`http://127.0.0.1:${port}/api/health`)).status).toBe(200);

      const status = io();
      expect(await main(["status"], { ...deps, io: status })).toBe(0);
      expect(status.outText).toContain("URL: https://mac.test.ts.net");
      expect(status.outText).toMatch(/core: (disconnected|connecting)/);

      const again = io();
      expect(await main(["start", "--port", String(port)], { ...deps, io: again })).toBe(0);
      expect(again.outText).toContain("already running");
      expect(events[1]).toBe("started true false");

      const logs = io();
      await main(["logs", "-n", "20"], { ...deps, io: logs });
      expect(logs.outText).toContain(`listening on 127.0.0.1:${port}`);

      const stop = io();
      expect(await main(["stop"], { ...deps, io: stop })).toBe(0);
      expect(stop.outText).toContain("stopped");
      expect(events[2]).toBe("stopping");
      expect(await controlAlive(socket)).toBe(false);
      const after = io();
      expect(await main(["status"], { ...deps, io: after })).toBe(1);
      expect(after.outText).toContain("not running");
      expect(await main(["stop"], { ...deps, io: io() })).toBe(0);
    } finally {
      await main(["stop"], { ...deps, io: io(), hooks: { onStarted: [], onStopping: [] } });
    }
  }, 90000);

  it("start reports a host that dies on launch with the log tail", async () => {
    const env = { ...process.env, HERDR_MOBILE_HOME: tmpHome() };
    const out = io();
    const code = await main(["start"], {
      env, io: out, state: new State({ env }), runner: fakeRunner({}), coreTransport: () => fakeCore().connect(), dist: makeDist(),
      hooks: { onStarted: [], onStopping: [] },
      runCommand: { cmd: process.execPath, args: ["-e", "console.log('boom on launch'); process.exit(3)"] },
      startTimeoutMs: 5000,
    });
    expect(code).toBe(1);
    expect(out.errText).toContain("exited 3");
    expect(out.errText).toContain("boom on launch");
  });

  it("formatChecks is exported for hooks to reuse", () => {
    expect(typeof formatChecks).toBe("function");
  });
});
