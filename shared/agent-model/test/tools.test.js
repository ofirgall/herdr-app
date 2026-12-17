import { describe, expect, test } from "bun:test";
import { TOOLS, compareVersions, detect, machineEnvArgs, makeTools, parseMachineEnv, parseVersion } from "../tools.js";

// A fake exec: `programs` maps "<machine>|<path>" ("" for this computer") to stdout; an
// unknown program exits 127. `env` maps a machine to its `$HOME\n$XDG_STATE_HOME`.
function fakeExec(programs = {}, env = {}) {
  const calls = [];
  const exec = async (cmd, args, opts = {}) => {
    const on = opts.on ?? "";
    calls.push({ cmd, args, on });
    if (cmd === "sh" && args[0] === "-c") return { stdout: env[on] ?? "", code: env[on] === undefined ? 1 : 0 };
    const key = `${on}|${cmd}`;
    if (!(key in programs)) return { stdout: "", stderr: "not found", code: 127 };
    const v = programs[key];
    if (v instanceof Error) throw v;
    return { stdout: v, code: 0 };
  };
  return { exec, calls };
}

describe("TOOLS", () => {
  test("minimums and features", () => {
    expect(TOOLS.ez.min).toBe("1.0.0");
    expect(TOOLS.fr.min).toBe("2.17.0");
    expect(TOOLS.ez.features.length).toBeGreaterThan(0);
    expect(TOOLS.fr.features.length).toBeGreaterThan(0);
  });
});

describe("parseVersion / compareVersions", () => {
  test("reads `<name> X.Y.Z`", () => {
    expect(parseVersion("ez 1.0.0\n", "ez")).toBe("1.0.0");
    expect(parseVersion("fr 2.17.3-beta", "fr")).toBe("2.17.3");
    expect(parseVersion("fr v2.17.0", "fr")).toBe("2.17.0");
    expect(parseVersion("fast-resume 2.17.0")).toBe("2.17.0");
  });
  test("garbage and other tools give null", () => {
    expect(parseVersion("command not found", "ez")).toBeNull();
    expect(parseVersion("fr 2.17", "fr")).toBeNull();
    expect(parseVersion("ez 1.0.0", "fr")).toBeNull();
    expect(parseVersion(undefined, "fr")).toBeNull();
  });
  test("compares numerically", () => {
    expect(compareVersions("2.9.0", "2.17.0")).toBe(-1);
    expect(compareVersions("2.17.0", "2.17.0")).toBe(0);
    expect(compareVersions("10.0.0", "9.9.9")).toBe(1);
    expect(compareVersions("junk", "1.0.0")).toBe(-1);
  });
});

describe("detect", () => {
  test("on the PATH", async () => {
    const { exec } = fakeExec({ "|ez": "ez 1.2.0\n" });
    expect(await detect({ exec, home: "/Users/me" }, "ez")).toEqual({
      tool: "ez", state: "available", path: "ez", version: "1.2.0", minimum: "1.0.0", hint: null,
    });
  });

  test("cargo-only install", async () => {
    const { exec, calls } = fakeExec({ "|/Users/me/.cargo/bin/ez": "ez 1.0.0\n" });
    const r = await detect({ exec, home: "/Users/me" }, "ez");
    expect(r.state).toBe("available");
    expect(r.path).toBe("/Users/me/.cargo/bin/ez");
    expect(calls.map((c) => c.cmd)).toEqual(["ez", "/Users/me/.cargo/bin/ez"]);
  });

  test("exit 127 everywhere, and a throw, is missing with a hint", async () => {
    const { exec } = fakeExec({ "|fr": new Error("spawn fr ENOENT") });
    const r = await detect({ exec, home: "/Users/me" }, "fr");
    expect(r).toMatchObject({ state: "missing", path: null, version: null, minimum: "2.17.0" });
    expect(r.hint).toContain("fr");
  });

  test("too old", async () => {
    const { exec } = fakeExec({ "|fr": "fr 2.9.0\n" });
    const r = await detect({ exec, home: "/h" }, "fr");
    expect(r).toMatchObject({ state: "too-old", version: "2.9.0", minimum: "2.17.0", path: "fr" });
    expect(r.hint).toContain("2.17.0");
    expect(r.hint).toContain("2.9.0");
  });

  test("garbage version is broken", async () => {
    const { exec } = fakeExec({ "|fr": "hello world\n" });
    const r = await detect({ exec, home: "/h" }, "fr");
    expect(r).toMatchObject({ state: "broken", path: "fr", version: null });
    expect(r.hint).toBeTruthy();
  });

  test("a good cargo copy beats an old or broken one on the PATH", async () => {
    const { exec } = fakeExec({ "|fr": "fr 2.9.0\n", "|/h/.cargo/bin/fr": "fr 2.17.0\n" });
    expect((await detect({ exec, home: "/h" }, "fr")).path).toBe("/h/.cargo/bin/fr");
  });

  test("a remote machine is passed through as `on`", async () => {
    const { exec, calls } = fakeExec({ "vps|fr": "fr 2.17.1\n" }, { vps: "/home/me\n" });
    const r = await detect({ exec, home: "/Users/me", on: "vps" }, "fr");
    expect(r.state).toBe("available");
    expect(calls.every((c) => c.on === "vps")).toBe(true);
  });

  test("fr on the computer, missing on vps", async () => {
    const { exec } = fakeExec({ "|fr": "fr 2.17.0\n" }, { vps: "/home/me\n" });
    expect((await detect({ exec, home: "/Users/me" }, "fr")).state).toBe("available");
    expect((await detect({ exec, home: "/Users/me", on: "vps" }, "fr")).state).toBe("missing");
  });
});

describe("remote homes", () => {
  test("machineEnvArgs is a fixed sh -c argv; parseMachineEnv reads it", () => {
    expect(machineEnvArgs().slice(0, 2)).toEqual(["sh", "-c"]);
    expect(machineEnvArgs()).toEqual(machineEnvArgs());
    expect(parseMachineEnv("/home/me\n/var/state")).toEqual({ home: "/home/me", stateDir: "/var/state" });
  });

  test("an unset XDG_STATE_HOME gives <home>/.local/state", () => {
    expect(parseMachineEnv("/home/me\n")).toEqual({ home: "/home/me", stateDir: "/home/me/.local/state" });
    expect(parseMachineEnv("/home/me")).toEqual({ home: "/home/me", stateDir: "/home/me/.local/state" });
    expect(parseMachineEnv("/home/me/\nrelative")).toEqual({ home: "/home/me", stateDir: "/home/me/.local/state" });
  });

  test("no usable home gives null", () => {
    expect(parseMachineEnv("")).toBeNull();
    expect(parseMachineEnv("nonsense\n")).toBeNull();
    expect(parseMachineEnv(undefined)).toBeNull();
  });

  test("the cargo candidate on vps is vps's home, never this computer's", async () => {
    const { exec, calls } = fakeExec({ "vps|/home/me/.cargo/bin/fr": "fr 2.17.0\n" }, { vps: "/home/me\n" });
    const r = await detect({ exec, home: "/Users/local", on: "vps" }, "fr");
    expect(r).toMatchObject({ state: "available", path: "/home/me/.cargo/bin/fr" });
    expect(calls.some((c) => c.cmd.includes("/Users/local"))).toBe(false);
  });

  test("home as a function of the machine skips the env probe", async () => {
    const { exec, calls } = fakeExec({ "vps|/srv/me/.cargo/bin/ez": "ez 1.0.0\n" });
    const r = await detect({ exec, home: (on) => (on === "vps" ? "/srv/me" : "/Users/me"), on: "vps" }, "ez");
    expect(r.path).toBe("/srv/me/.cargo/bin/ez");
    expect(calls.some((c) => c.cmd === "sh")).toBe(false);
  });

  test("a function that gives nothing falls back to the env probe", async () => {
    const { exec } = fakeExec({ "vps|/home/me/.cargo/bin/ez": "ez 1.0.0\n" }, { vps: "/home/me\n" });
    expect((await detect({ exec, home: () => undefined, on: "vps" }, "ez")).state).toBe("available");
  });

  test("an env probe that fails leaves only the PATH candidate", async () => {
    const { exec, calls } = fakeExec({}, {});
    expect((await detect({ exec, on: "vps" }, "ez")).state).toBe("missing");
    expect(calls.filter((c) => c.cmd === "ez" || c.cmd.endsWith("/ez")).length).toBe(1);
  });
});

describe("makeTools", () => {
  const minutes = (n) => n * 60 * 1000;
  function setup(programs, env) {
    const f = fakeExec(programs, env);
    let t = 1000;
    const tools = makeTools({ exec: f.exec, home: "/Users/me", now: () => t });
    return { ...f, tools, advance: (ms) => (t += ms) };
  }
  const probes = (calls, cmd) => calls.filter((c) => c.cmd === cmd || c.cmd.endsWith(`/${cmd}`)).length;

  test("available results are cached for good", async () => {
    const { tools, calls, advance } = setup({ "|ez": "ez 1.0.0\n" });
    await tools.get("ez");
    advance(minutes(60));
    expect((await tools.get("ez")).state).toBe("available");
    expect(probes(calls, "ez")).toBe(1);
  });

  test("a missing tool is not probed again before 5 minutes, then is", async () => {
    const programs = {};
    const { tools, calls, advance } = setup(programs);
    expect((await tools.get("ez")).state).toBe("missing");
    const first = probes(calls, "ez");
    advance(minutes(5) - 1);
    await tools.get("ez");
    expect(probes(calls, "ez")).toBe(first);
    programs["|ez"] = "ez 1.0.0\n";
    advance(1);
    expect((await tools.get("ez")).state).toBe("available");
    expect(probes(calls, "ez")).toBeGreaterThan(first);
  });

  test("the 5 minutes count from the last probe, not the first", async () => {
    const { tools, calls, advance } = setup({});
    await tools.get("fr");
    advance(minutes(5));
    await tools.get("fr");
    const n = probes(calls, "fr");
    advance(minutes(4));
    await tools.get("fr");
    expect(probes(calls, "fr")).toBe(n);
  });

  test("invalidate forces a new probe", async () => {
    const { tools, calls } = setup({ "|fr": "fr 2.17.0\n" });
    await tools.get("fr");
    tools.invalidate("fr");
    await tools.get("fr");
    expect(probes(calls, "fr")).toBe(2);
  });

  test("two machines are cached apart", async () => {
    const { tools, calls } = setup({ "|fr": "fr 2.17.0\n" }, { vps: "/home/me\n" });
    expect((await tools.get("fr")).state).toBe("available");
    expect((await tools.get("fr", "vps")).state).toBe("missing");
    expect((await tools.get("fr")).state).toBe("available");
    tools.invalidate("fr", "vps");
    expect((await tools.get("fr")).state).toBe("available");
    expect(calls.filter((c) => c.on === "").length).toBe(1);
  });

  test("the env probe runs once per machine", async () => {
    const { tools, calls } = setup({ "vps|/home/me/.cargo/bin/ez": "ez 1.0.0\n" }, { vps: "/home/me\n" });
    await tools.get("ez", "vps");
    await tools.get("fr", "vps");
    tools.invalidate("ez", "vps");
    await tools.get("ez", "vps");
    expect(calls.filter((c) => c.cmd === "sh" && c.on === "vps").length).toBe(1);
    expect(await tools.machine("vps")).toEqual({ home: "/home/me", stateDir: "/home/me/.local/state" });
    expect(calls.filter((c) => c.cmd === "sh").length).toBe(1);
  });

  test("concurrent gets share one probe", async () => {
    const { tools, calls } = setup({ "|ez": "ez 1.0.0\n" });
    await Promise.all([tools.get("ez"), tools.get("ez")]);
    expect(probes(calls, "ez")).toBe(1);
  });
});
