import { describe, expect, it } from "vitest";
import { makeDataTools, toFact } from "../../src/data/tools.ts";
import { makeExec } from "../../src/data/exec.ts";
import type { RunResult } from "../../src/runner.ts";
import { emptyMachine } from "../helpers.ts";
import { dataHost, execScript } from "./helpers.ts";

const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: "" });
const missing: RunResult = { code: null, stdout: "", stderr: "", error: "ENOENT" };

/** A runner by exact "cmd arg arg" key (the host's home is /home/u). */
function runnerOf(table: Record<string, RunResult>) {
  const calls: string[] = [];
  const run = async (cmd: string, args: string[]) => { const k = [cmd, ...args].join(" "); calls.push(k); return table[k] ?? missing; };
  return Object.assign(run, { calls });
}
const seamOf = (runner: ReturnType<typeof runnerOf>, remotes: { name: string; state: string }[] = [], remoteCalls: any[] = [], remote: (argv: string[], on: string) => RunResult = () => missing) =>
  makeExec({
    runner, thisMachine: "me", env: {},
    core: { call: async (m: string, p: any) => {
      if (m === "machine.list") return { machines: remotes };
      if (m === "machine.exec") { remoteCalls.push(p); const r = remote(p.argv, p.on); return { code: r.code, stdout: Buffer.from(r.stdout).toString("base64"), stderr: r.stderr }; }
      throw new Error(m);
    } } as never,
  });

const GOOD = { "git --version": ok("git version 2.43.0\n"), "gh --version": ok("gh version 2.45.0 (2024-03-01)\n"), "gh auth status": ok("Logged in") };

describe("tools", () => {
  it("missing ez (127): state missing, not ok, with a hint; others unaffected", async () => {
    const r = runnerOf({ ...GOOD, "ez --version": { code: 127, stdout: "", stderr: "not found" }, "fr --version": ok("fr 2.20.0\n") });
    const t = await makeDataTools({ seam: seamOf(r), home: "/home/u" }).local();
    expect(t.ez).toMatchObject({ ok: false, state: "missing" });
    expect(t.ez.reason).toBeTruthy();
    expect(t.fr).toMatchObject({ ok: true, state: "available", version: "2.20.0" });
    expect(t.git).toMatchObject({ ok: true, version: "2.43.0" });
  });

  it("finds ez in ~/.cargo/bin when it is not on the PATH", async () => {
    const r = runnerOf({ ...GOOD, "/home/u/.cargo/bin/ez --version": ok("ez 1.5.0\n"), "fr --version": ok("fr 2.20.0\n") });
    const t = await makeDataTools({ seam: seamOf(r), home: "/home/u" }).local();
    expect(t.ez).toMatchObject({ ok: true, state: "available", version: "1.5.0" });
    expect(r.calls).toContain("/home/u/.cargo/bin/ez --version");
  });

  it("fr too old gives the shared hint, version and minimum", async () => {
    const r = runnerOf({ ...GOOD, "ez --version": ok("ez 1.5.0\n"), "fr --version": ok("fr 2.9.0\n") });
    const t = await makeDataTools({ seam: seamOf(r), home: "/home/u" }).local();
    expect(t.fr).toMatchObject({ ok: false, state: "too-old", version: "2.9.0" });
    expect(t.fr.minimum).toBeTruthy();
    expect(t.fr.reason).toBeTruthy();
  });

  it("gh auth status failing: not ok, says to log in; gh missing: login shell PATH is tried", async () => {
    const r = runnerOf({ ...GOOD, "gh auth status": { code: 1, stdout: "", stderr: "not logged in" } });
    const t = await makeDataTools({ seam: seamOf(r), home: "/home/u" }).local();
    expect(t.gh).toMatchObject({ ok: false, state: "broken" });
    expect(t.gh.reason).toMatch(/gh auth login/);

    const r2 = runnerOf({ "git --version": ok("git version 2.43.0"), "sh -lc command -v gh": ok("/opt/bin/gh\n"), "/opt/bin/gh --version": ok("gh version 2.45.0"), "/opt/bin/gh auth status": ok("") });
    const t2 = await makeDataTools({ seam: seamOf(r2), home: "/home/u", shell: "sh" }).local();
    expect(t2.gh).toMatchObject({ ok: true, version: "2.45.0" });
    const r3 = runnerOf({});
    expect((await makeDataTools({ seam: seamOf(r3), home: "/home/u", shell: "sh" }).local()).gh).toMatchObject({ ok: false, state: "missing" });
  });

  it("caches for 5 minutes and re-probes after", async () => {
    let now = 1000;
    const r = runnerOf({ ...GOOD, "ez --version": ok("ez 1.5.0"), "fr --version": ok("fr 2.20.0") });
    const tools = makeDataTools({ seam: seamOf(r), home: "/home/u", now: () => now });
    await tools.local();
    const n = r.calls.length;
    await tools.local();
    expect(r.calls.length).toBe(n);
    now += 5 * 60 * 1000 + 1;
    await tools.local();
    expect(r.calls.length).toBeGreaterThan(n);
  });

  it("machineTools: fr under a remote machine's own ~/.cargo/bin, missing on another, an unreachable one", async () => {
    const remoteCalls: any[] = [];
    const r = runnerOf({ ...GOOD, "ez --version": ok("ez 1.5.0"), "fr --version": ok("fr 2.20.0") });
    const home = "printf '%s\\n%s\\n' \"$HOME\" \"${XDG_STATE_HOME:-}\"";
    const seam = seamOf(r, [{ name: "devbox", state: "connected" }, { name: "bare", state: "connected" }, { name: "off", state: "unavailable" }], remoteCalls, (argv, on) => {
      const k = argv.join(" ");
      if (argv[0] === "sh" && argv.some((a) => a.includes("HOME"))) return ok(on === "devbox" ? "/home/dev\n\n" : "/home/bare\n\n");
      if (on === "devbox" && k === "/home/dev/.cargo/bin/fr --version") return ok("fr 2.20.0\n");
      return missing;
    });
    expect(home).toBeTruthy();
    const s = await makeDataTools({ seam, home: "/home/u" }).snapshot();
    expect(s.machineTools.me).toEqual({ reachable: true, fr: s.tools.fr });
    expect(s.machineTools.devbox).toMatchObject({ reachable: true, fr: { ok: true, state: "available", version: "2.20.0" } });
    expect(s.machineTools.bare).toMatchObject({ reachable: true, fr: { ok: false, state: "missing" } });
    expect(s.machineTools.off).toEqual({ reachable: false, fr: null });
    // the probes of devbox went through machine.exec with `on`
    expect(remoteCalls.every((c) => c.on === "devbox" || c.on === "bare")).toBe(true);
    expect(remoteCalls.some((c) => c.on === "off")).toBe(false);
  });

  it("toFact maps the shared result", () => {
    expect(toFact({ tool: "fr", state: "too-old", path: "fr", version: "2.9.0", minimum: "2.17.0", hint: "update" })).toEqual({ ok: false, state: "too-old", reason: "update", version: "2.9.0", minimum: "2.17.0" });
  });

  it("is wired into the host: the real runner table through dataHost", async () => {
    const h = await dataHost({ machine: emptyMachine(), runner: { "git --version": "git version 2.43.0", "gh --version": "gh version 2.45.0", "gh auth status": "", "ez --version": "ez 1.5.0", "fr --version": "fr 2.20.0" }, scripts: { "machine.exec": execScript({}) } });
    expect((await h.data.tools.local()).ez.ok).toBe(true);
  });
});
