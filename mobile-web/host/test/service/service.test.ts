import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { CliContext } from "../../src/cli-types.ts";
import { installService, plistPath, serviceSpec, uninstallService, unitPath } from "../../src/service/install.ts";
import { LOG_MAX_BYTES, logRotationModule, rotateLog } from "../../src/service/rotate.ts";
import { buildPlist, buildUnit, type ServiceSpec } from "../../src/service/units.ts";
import { State } from "../../src/state.ts";
import type { CommandRunner } from "../../src/runner.ts";
import { tmpDir } from "../helpers.ts";

/** Parses the plist subset launchd files use: dict, array, string, true, false. */
function parsePlist(text: string): any {
  const body = text.slice(text.indexOf("<dict>"));
  const re = /<(\/?)(dict|array|string|true|false|key)(\/?)>|([^<]+)/g;
  const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const toks = [...body.matchAll(re)].filter((m) => !(m[4] !== undefined && !m[4].trim()));
  let i = 0;
  const value = (): any => {
    const t = toks[i++]!;
    const name = t[2];
    if (name === "true") return true;
    if (name === "false") return false;
    if (name === "string") {
      if (t[3] === "/") return "";
      const txt = toks[i]![4] !== undefined ? unesc(toks[i++]![4]!) : "";
      i++; // </string>
      return txt;
    }
    if (name === "array") {
      const arr: any[] = [];
      while (!(toks[i]![1] === "/" && toks[i]![2] === "array")) arr.push(value());
      i++;
      return arr;
    }
    if (name === "dict") {
      const o: Record<string, any> = {};
      while (!(toks[i]![1] === "/" && toks[i]![2] === "dict")) {
        i++; // <key>
        const k = unesc(toks[i++]![4]!);
        i++; // </key>
        o[k] = value();
      }
      i++;
      return o;
    }
    throw new Error(`bad plist near ${t[0]}`);
  };
  return value();
}

const SPEC: ServiceSpec = {
  args: ["/usr/local/bin/node", "/Users/a b/repo/node_modules/tsx/dist/cli.mjs", "/Users/a b/repo/mobile-web/host/src/cli.ts", "run"],
  env: { HERDR_MOBILE_HOME: "/tmp/h & <m>", PATH: "/usr/bin:/bin" },
  logPath: "/Users/a b/.config/herdr-mobile/host.log",
};

describe("plist", () => {
  it("has the launchd keys and values", () => {
    const p = parsePlist(buildPlist(SPEC));
    expect(p).toEqual({
      Label: "dev.herdr.mobile",
      ProgramArguments: SPEC.args,
      EnvironmentVariables: SPEC.env,
      RunAtLoad: true,
      KeepAlive: { SuccessfulExit: false },
      StandardOutPath: SPEC.logPath,
      StandardErrorPath: SPEC.logPath,
    });
  });
  it("escapes XML in paths with spaces, ampersands and angle brackets", () => {
    const t = buildPlist(SPEC);
    expect(t).toContain("<string>/Users/a b/repo/mobile-web/host/src/cli.ts</string>");
    expect(t).toContain("<string>/tmp/h &amp; &lt;m&gt;</string>");
    expect(t).not.toContain("h & <m>");
  });
  it("leaves out EnvironmentVariables when there are none", () => {
    expect(buildPlist({ ...SPEC, env: {} })).not.toContain("EnvironmentVariables");
  });
});

describe("systemd unit", () => {
  it("is the exact text for given inputs", () => {
    expect(buildUnit({ args: ["/usr/bin/node", "/opt/my repo/cli.js", "run"], env: { HERDR_MOBILE_HOME: "/h/100%", PATH: "/usr/bin" }, logPath: "/h/host.log" })).toBe(`[Unit]
Description=Herdr mobile web host

[Service]
Type=simple
ExecStart="/usr/bin/node" "/opt/my repo/cli.js" "run"
Restart=on-failure
RestartSec=3
Environment="HERDR_MOBILE_HOME=/h/100%%"
Environment="PATH=/usr/bin"
StandardOutput=append:/h/host.log
StandardError=append:/h/host.log

[Install]
WantedBy=default.target
`);
  });
});

function setup(files: { running?: () => boolean } = {}) {
  const home = tmpDir("svc-");
  const state = new State({ dir: join(home, "state") });
  const calls: string[] = [];
  let loaded = false;
  let running = false;
  const table: { fail?: string } = {};
  const runner: CommandRunner = async (cmd, args) => {
    calls.push([cmd, ...args].join(" "));
    const a = args.join(" ");
    const ok = { code: 0, stdout: "", stderr: "" };
    if (cmd === "launchctl") {
      if (args[0] === "print") return { ...ok, code: loaded ? 0 : 113 };
      if (args[0] === "bootstrap") { if (table.fail === "bootstrap") return { ...ok, code: 5, stderr: "Bootstrap failed: 5" }; loaded = true; running = true; return ok; }
      if (args[0] === "bootout") { loaded = false; running = false; return ok; }
    }
    if (cmd === "systemctl") {
      if (a.includes("is-active")) return { ...ok, code: loaded ? 0 : 3 };
      if (a.includes("enable --now")) { loaded = true; running = true; }
      if (a.includes("disable --now")) { loaded = false; running = false; }
    }
    return ok;
  };
  const out: string[] = [], err: string[] = [];
  const ctx = {
    io: { out: (t: string) => out.push(t), err: (t: string) => err.push(t), readLine: async () => null },
    env: { HERDR_MOBILE_HOME: state.dir, HERDR_MOBILE_HC: "/nonexistent/hc", PATH: "/usr/bin:/bin" },
    state, runner, flags: { service: true, follow: false, lines: 50, json: false },
    running: async () => running,
  } as unknown as CliContext;
  const deps = { home, uid: 501, execPath: "/usr/local/bin/node", cliPath: "/repo/mobile-web/host/src/cli.ts", tsxCli: "/repo/node_modules/tsx/dist/cli.mjs", waitMs: 200 };
  return { home, ctx, calls, out, err, deps, table, setLoaded: (v: boolean) => { loaded = v; running = v; } };
}

describe("install and uninstall", () => {
  it("macOS: writes the plist, bootstraps into gui/<uid>, and uninstall boots out and removes the file", async () => {
    const t = setup();
    expect(await installService(t.ctx, { ...t.deps, platform: "darwin" })).toBe(0);
    expect(t.calls).toEqual(["launchctl print gui/501/dev.herdr.mobile", `launchctl bootstrap gui/501 ${plistPath(t.home)}`]);
    const p = parsePlist(readFileSync(plistPath(t.home), "utf8"));
    expect(p.ProgramArguments).toEqual(["/usr/local/bin/node", "/repo/node_modules/tsx/dist/cli.mjs", "/repo/mobile-web/host/src/cli.ts", "run"]);
    expect(p.EnvironmentVariables).toEqual({ HERDR_MOBILE_HOME: t.ctx.state.dir, HERDR_MOBILE_HC: "/nonexistent/hc", PATH: "/usr/bin:/bin" });
    expect(p.StandardOutPath).toBe(join(t.ctx.state.dir, "host.log"));
    t.calls.length = 0;
    expect(await uninstallService(t.ctx, { ...t.deps, platform: "darwin" })).toBe(0);
    expect(t.calls).toEqual(["launchctl bootout gui/501/dev.herdr.mobile"]);
    expect(existsSync(plistPath(t.home))).toBe(false);
  });
  it("macOS: an already loaded service is booted out before bootstrap", async () => {
    const t = setup();
    t.setLoaded(true);
    expect(await installService(t.ctx, { ...t.deps, platform: "darwin" })).toBe(0);
    expect(t.calls).toEqual(["launchctl print gui/501/dev.herdr.mobile", "launchctl bootout gui/501/dev.herdr.mobile", `launchctl bootstrap gui/501 ${plistPath(t.home)}`]);
  });
  it("macOS: a failing bootstrap is reported with its message", async () => {
    const t = setup();
    t.table.fail = "bootstrap";
    expect(await installService(t.ctx, { ...t.deps, platform: "darwin" })).toBe(1);
    expect(t.err.join("")).toContain("Bootstrap failed: 5");
  });
  it("Linux: writes the unit, reloads, enables --now; uninstall disables --now, removes, reloads", async () => {
    const t = setup();
    expect(await installService(t.ctx, { ...t.deps, platform: "linux" })).toBe(0);
    expect(t.calls).toEqual([
      "systemctl --user is-active --quiet herdr-mobile",
      "systemctl --user daemon-reload",
      "systemctl --user enable --now herdr-mobile",
    ]);
    const unit = readFileSync(unitPath(t.home), "utf8");
    expect(unit).toContain('ExecStart="/usr/local/bin/node" "/repo/node_modules/tsx/dist/cli.mjs" "/repo/mobile-web/host/src/cli.ts" "run"');
    expect(unit).toContain("Restart=on-failure");
    t.calls.length = 0;
    expect(await uninstallService(t.ctx, { ...t.deps, platform: "linux" })).toBe(0);
    expect(t.calls).toEqual(["systemctl --user disable --now herdr-mobile", "systemctl --user daemon-reload"]);
    expect(existsSync(unitPath(t.home))).toBe(false);
  });
  it("Linux: an active unit is restarted to pick up the new file", async () => {
    const t = setup();
    t.setLoaded(true);
    await installService(t.ctx, { ...t.deps, platform: "linux" });
    expect(t.calls.at(-1)).toBe("systemctl --user restart herdr-mobile");
  });
  it("refuses unsupported platforms", async () => {
    const t = setup();
    expect(await installService(t.ctx, { ...t.deps, platform: "win32" })).toBe(1);
    expect(t.calls).toEqual([]);
  });
  it("the plain (non-service) tsx launcher is left out for a compiled .js script", () => {
    const t = setup();
    expect(serviceSpec(t.ctx, { ...t.deps, cliPath: "/repo/dist/cli.js" }).args).toEqual(["/usr/local/bin/node", "/repo/dist/cli.js", "run"]);
  });
  it("--port is carried as HERDR_MOBILE_PORT", () => {
    const t = setup();
    t.ctx.flags.port = 9000;
    expect(serviceSpec(t.ctx, t.deps).env.HERDR_MOBILE_PORT).toBe("9000");
  });
});

describe("log rotation", () => {
  const logFile = () => { const d = tmpDir("rot-"); mkdirSync(d, { recursive: true }); return join(d, "host.log"); };
  it("does nothing at or below the threshold", () => {
    const f = logFile();
    writeFileSync(f, "x".repeat(100));
    expect(rotateLog(f, 100)).toBe(false);
    expect(existsSync(`${f}.1`)).toBe(false);
  });
  it("above the threshold: copies to .1 (keeping one), truncates, and appends continue from zero", () => {
    const f = logFile();
    writeFileSync(f, "a".repeat(101));
    expect(rotateLog(f, 100)).toBe(true);
    expect(readFileSync(`${f}.1`, "utf8")).toBe("a".repeat(101));
    expect(statSync(f).size).toBe(0);
    expect(statSync(`${f}.1`).mode & 0o777).toBe(0o600);
    appendFileSync(f, "new\n");
    writeFileSync(f, "b".repeat(150), { flag: "a" });
    expect(rotateLog(f, 100)).toBe(true);
    expect(readFileSync(`${f}.1`, "utf8")).toBe("new\n" + "b".repeat(150)); // the older .1 is replaced
  });
  it("the default threshold is 5 MB", () => expect(LOG_MAX_BYTES).toBe(5 * 1024 * 1024));
  it("the host module rotates at start and on the hourly timer", () => {
    vi.useFakeTimers();
    try {
      const dir = tmpDir("rot-");
      const state = new State({ dir });
      const log = join(dir, "host.log");
      writeFileSync(log, "z".repeat(60));
      const lines: string[] = [];
      let stopping: (() => void) | undefined;
      const host = { state, log: (l: string) => lines.push(l), onStopping: (fn: () => void) => { stopping = fn; } } as any;
      logRotationModule(host, { maxBytes: 50 });
      expect(statSync(log).size).toBe(0);
      expect(readFileSync(`${log}.1`, "utf8")).toBe("z".repeat(60));
      writeFileSync(log, "y".repeat(70));
      vi.advanceTimersByTime(60 * 60 * 1000);
      expect(statSync(log).size).toBe(0);
      expect(readFileSync(`${log}.1`, "utf8")).toBe("y".repeat(70));
      stopping!();
      writeFileSync(log, "w".repeat(70));
      vi.advanceTimersByTime(2 * 60 * 60 * 1000);
      expect(statSync(log).size).toBe(70);
    } finally { vi.useRealTimers(); }
  });
});
