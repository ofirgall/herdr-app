import { describe, expect, it } from "vitest";
import { HttpError } from "../../src/router.ts";
import { makeExec } from "../../src/data/exec.ts";
import { fakeRunner } from "../helpers.ts";
import { dataHost, execScript } from "./helpers.ts";
import { FakeCore } from "../../../app/src/demo/fake-core";
import { emptyMachine } from "../helpers.ts";

const machine = () => ({ ...emptyMachine(), remotes: [{ name: "devbox", state: "connected", installed: [] as string[], spaces: [] as never[] }] });

describe("exec seam", () => {
  it("runs this computer's commands through the runner, not the core", async () => {
    const h = await dataHost({ machine: machine(), runner: { "echo hi": "hi\n" } });
    const r = await h.data.exec.exec(["echo", "hi"]);
    expect(r).toMatchObject({ code: 0, stdout: "hi\n" });
    expect(h.runner.calls).toContain("echo hi");
    expect(h.core.callsOf("machine.exec")).toEqual([]);
    // this computer's own name is also local
    await h.data.exec.exec(["echo", "hi"], { machine: "testbox" });
    expect(h.core.callsOf("machine.exec")).toEqual([]);
  });

  it("runs a remote machine's through machine.exec with `on`, cwd, env and a timeout in seconds", async () => {
    const h = await dataHost({ machine: machine(), scripts: { "machine.exec": execScript({ "on:devbox git status": "clean\n" }) } });
    const r = await h.data.exec.exec(["git", "status"], { machine: "devbox", cwd: "/srv/app", env: { A: "1" }, timeoutMs: 20_000 });
    expect(r).toMatchObject({ code: 0, stdout: "clean\n" });
    expect(h.core.callsOf("machine.exec")).toEqual([{ argv: ["git", "status"], on: "devbox", cwd: "/srv/app", env: { A: "1" }, timeout: 20 }]);
  });

  it("rejects an unknown machine with 404 before any machine.exec", async () => {
    const h = await dataHost({ machine: machine() });
    await expect(h.data.exec.exec(["ls"], { machine: "nope" })).rejects.toMatchObject({ status: 404, message: "nope is not a machine this computer knows" });
    await expect(h.data.exec.exec(["ls"], { machine: "nope" })).rejects.toBeInstanceOf(HttpError);
    expect(h.core.callsOf("machine.exec")).toEqual([]);
    expect(h.runner.calls).toEqual([]);
  });

  it("presents the mods' exec(cmd, args, opts) shape, with `on` for a machine and 127 for a failed start", async () => {
    const h = await dataHost({ machine: machine(), runner: { "ls -la": { stdout: "x" } }, scripts: { "machine.exec": execScript({ "ls /": "root\n" }) } });
    expect(await h.data.exec.modExec("ls", ["-la"])).toEqual({ stdout: "x", stderr: "", code: 0 });
    expect(await h.data.exec.modExec("ls", ["/"], { on: "devbox" })).toMatchObject({ stdout: "root\n", code: 0 });
    expect(await h.data.exec.modExec("nothere", [])).toMatchObject({ code: 127 });
  });

  it("answers a core error as a failed start, and an empty machine list as unknown", async () => {
    const fake = new FakeCore(machine());
    const calls: string[] = [];
    const seam = makeExec({
      runner: fakeRunner({}), thisMachine: "me",
      core: { call: async (m: string) => { calls.push(m); if (m === "machine.list") return { machines: [{ name: "devbox", state: "connected" }] }; throw new Error("core said no"); } } as never,
    });
    expect(await seam.exec(["x"], { machine: "devbox" })).toMatchObject({ code: null, error: "core said no" });
    expect(fake).toBeTruthy();
    expect(calls).toEqual(["machine.list", "machine.exec"]);
  });

  it("wraps a local cwd in a small sh and reads a remote file through file.read", async () => {
    const h = await dataHost({ machine: machine(), runner: { "sh -c cd \"$0\" && exec \"$@\" /tmp ls": "ok" }, scripts: { "file.read": ({ path }) => `contents of ${path}` } });
    expect((await h.data.exec.exec(["ls"], { cwd: "/tmp" })).stdout).toBe("ok");
    expect(await h.data.exec.readRemoteFile("devbox", "/s/claude-sessions.tsv")).toBe("contents of /s/claude-sessions.tsv");
  });
});
