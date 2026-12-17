import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MdpLinks, INSTALL_HINT, parseEnsure, type Ensurer } from "../../src/mdp/link.ts";
import type { ExecResult } from "../../src/data/exec.ts";

const up = (port: number, extra: Record<string, unknown> = {}): ExecResult => ({ code: 0, stderr: "", stdout: JSON.stringify({ port, token: `tok${port}`, version: "1.1.0", protocol: { major: 1, minor: 0 }, ...extra }) + "\n" });
const noBinary: ExecResult = { code: null, stdout: "", stderr: "", error: "ENOENT" };

/** An ensurer answering per machine from a mutable table; records every call. */
function fake(answer: (argv: string[], machine: string | undefined) => ExecResult) {
  const calls: { argv: string[]; machine?: string }[] = [];
  const exec: Ensurer = async (argv, o) => { calls.push({ argv, ...(o?.machine ? { machine: o.machine } : {}) }); return answer(argv, o?.machine); };
  return { exec, calls };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("mdp links", () => {
  it("runs the fixed argv locally and on a remote machine, and keeps port and token", async () => {
    const f = fake((_a, m) => up(m ? 6002 : 6001));
    const links = new MdpLinks({ exec: f.exec, thisMachine: "mac" });
    expect(await links.ensure("mac")).toMatchObject({ state: "up", port: 6001, token: "tok6001", protocol: { major: 1, minor: 0 } });
    expect(await links.ensure("devbox")).toMatchObject({ state: "up", port: 6002 });
    expect(f.calls).toEqual([{ argv: ["mdp", "daemon", "--ensure"] }, { argv: ["mdp", "daemon", "--ensure"], machine: "devbox" }]);
    await links.ensure("mac");
    expect(f.calls).toHaveLength(2); // cached
    links.stop();
  });

  it("passes --run-dir for this computer only", async () => {
    const f = fake(() => up(6001));
    const links = new MdpLinks({ exec: f.exec, thisMachine: "mac", runDir: "/tmp/scratch" });
    await links.ensure("mac");
    await links.ensure("devbox");
    expect(f.calls[0]!.argv).toEqual(["mdp", "daemon", "--ensure", "--run-dir", "/tmp/scratch"]);
    expect(f.calls[1]!.argv).toEqual(["mdp", "daemon", "--ensure"]);
    links.stop();
  });

  it("a missing binary is `missing` with the install hint (after a login-shell try), and other machines are unaffected", async () => {
    const f = fake((_a, m) => (m === "devbox" ? noBinary : up(6001)));
    const links = new MdpLinks({ exec: f.exec, thisMachine: "mac" });
    expect(await links.ensure("devbox")).toEqual({ state: "missing", reason: INSTALL_HINT });
    expect(f.calls.map((c) => c.argv[0])).toEqual(["mdp", "sh"]); // the plain name, then the fixed PATH-extending shell
    expect(await links.ensure("mac")).toMatchObject({ state: "up" });
    expect((await links.fact("devbox"))).toMatchObject({ ok: false, state: "missing", reason: INSTALL_HINT });
    expect((await links.fact("mac"))).toMatchObject({ ok: true, state: "available", version: "1.1.0" });
    links.stop();
  });

  it("an exit code 127 from a remote machine counts as missing", async () => {
    const links = new MdpLinks({ exec: fake(() => ({ code: 127, stdout: "", stderr: "mdp: not found" })).exec, thisMachine: "mac" });
    expect((await links.ensure("devbox")).state).toBe("missing");
    links.stop();
  });

  it("a restart on a new port: refresh finds it and tells the listeners once", async () => {
    let port = 6001;
    const f = fake(() => up(port));
    const links = new MdpLinks({ exec: f.exec, thisMachine: "mac" });
    const changes: string[] = [];
    links.onChange((m, i) => changes.push(`${m}:${i.state === "up" ? i.port : i.state}`));
    await links.ensure("mac");
    port = 6005;
    expect(await links.refresh("mac")).toMatchObject({ state: "up", port: 6005 });
    await links.refresh("mac"); // the same again: nothing to tell
    expect(changes).toEqual(["mac:6001", "mac:6005"]);
    links.stop();
  });

  it("an old daemon without `protocol` is unreachable, with the reason; so is another major", async () => {
    expect(parseEnsure(JSON.stringify({ port: 1, token: "t", version: "0.9" }))).toMatchObject({ state: "unreachable", reason: expect.stringMatching(/too old/) });
    expect(parseEnsure(JSON.stringify({ port: 1, token: "t", protocol: { major: 2, minor: 0 } }))).toMatchObject({ state: "unreachable", reason: expect.stringMatching(/protocol 2/) });
    expect(parseEnsure("log line\n" + JSON.stringify({ port: 7, token: "t", protocol: { major: 1, minor: 3 } }))).toMatchObject({ state: "up", port: 7, protocol: { major: 1, minor: 3 } });
    expect(parseEnsure("nonsense")).toMatchObject({ state: "unreachable" });
    const links = new MdpLinks({ exec: fake(() => ({ code: 0, stderr: "", stdout: JSON.stringify({ port: 1, token: "t" }) })).exec, thisMachine: "mac" });
    expect(await links.ensure("mac")).toMatchObject({ state: "unreachable" });
    links.stop();
  });

  it("retries a failed machine after 5 s, 30 s, then every 2 min, and recovers", async () => {
    let ok = false;
    const f = fake(() => (ok ? up(6001) : { code: 1, stdout: "", stderr: "daemon failed to start" }));
    const links = new MdpLinks({ exec: f.exec, thisMachine: "mac" });
    expect(await links.ensure("mac")).toMatchObject({ state: "unreachable", reason: expect.stringContaining("daemon failed to start") });
    await links.ensure("mac"); // inside the backoff: no new run
    expect(f.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(f.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(f.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(f.calls).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(f.calls).toHaveLength(4);
    ok = true;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(links.get("mac")).toMatchObject({ state: "up", port: 6001 });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(f.calls).toHaveLength(5); // up: no more retries
    links.stop();
  });

  it("overlapping calls share one run", async () => {
    const f = fake(() => up(6001));
    const links = new MdpLinks({ exec: f.exec, thisMachine: "mac" });
    await Promise.all([links.ensure("mac"), links.ensure("mac"), links.refresh("mac")]);
    expect(f.calls).toHaveLength(1);
    links.stop();
  });
});
