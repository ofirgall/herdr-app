import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Core } from "../../src/core/core";
import { AGENT_COMMANDS, checkArgv, checkInstalled, launchArgv, parseCheck, startAgent, terminalExec } from "../../src/core/agents";
import { MachineStore } from "../../src/core/machines";
import { pair } from "./helpers";
import { until } from "../ui/setup";

const complete = "\nherdr-check-complete\n";

describe("argv builders", () => {
  it("keep the command at argv[4..] (the Windows fallback reads it there)", () => {
    const command = ["codex", "a 'quoted' task", ""];
    const argv = launchArgv(command);
    expect(argv.slice(0, 2)).toEqual(["sh", "-c"]);
    expect(argv[3]).toBe("sh");
    expect(argv.slice(4)).toEqual(command);
    expect(checkArgv(["claude", "codex"]).slice(4)).toEqual(["claude", "codex"]);
  });

  it("select the shell there and quote only the fixed scripts", () => {
    const script = launchArgv(["x"])[2];
    expect(script).toContain('shell=${SHELL:-/bin/sh}');
    expect(script).toContain(`fish) exec "$shell" -lic 'command $argv[2..]; exec $argv[1] -li' "$shell" "$@" ;;`);
    expect(script).toContain(`sh|bash|zsh|dash|ksh) exec "$shell" -lic '"$@"; exec "$0" -li' "$shell" "$@" ;;`);
    expect(script).toContain(`*) exec sh -c '"$@"; exec "\${SHELL:-sh}" -i' sh "$@" ;;`);
    expect(checkArgv([])[2]).toContain("herdr-has:%s\\n");
    expect(checkArgv([])[2]).toContain("herdr-check-complete");
  });
});

// The wrappers run in a real shell with a scratch home (as src/remote_shell.rs's tests do).
const home = (() => {
  const dir = mkdtempSync(join(tmpdir(), "herdr-shell-"));
  mkdirSync(join(dir, "agent bin"));
  writeFileSync(join(dir, ".zprofile"), 'export HERDR_TEST_LOGIN=loaded\nexport HERDR_TEST_BIN="$HOME/agent bin"\n');
  writeFileSync(join(dir, ".zshrc"), 'export PATH="$HERDR_TEST_BIN:$PATH"\nalias missing_agent="printf alias"\n');
  writeFileSync(join(dir, ".bash_profile"), 'export HERDR_TEST_LOGIN=loaded\nexport HERDR_TEST_BIN="$HOME/agent bin"\n. "$HOME/.bashrc"\n');
  writeFileSync(join(dir, ".bashrc"), 'case $- in *i*) ;; *) return;; esac\nexport PATH="$HERDR_TEST_BIN:$PATH"\nalias missing_agent="printf alias"\n');
  const bin = join(dir, "agent bin", "fixture_agent");
  writeFileSync(bin, "#!/bin/sh\nprintf '<%s>\\n' \"$HERDR_TEST_LOGIN\" \"$@\"\n");
  chmodSync(bin, 0o755);
  return dir;
})();

function run(argv: string[], shell?: string) {
  const env: Record<string, string> = { HOME: home, ZDOTDIR: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", TERM: "dumb" };
  if (shell) env.SHELL = shell;
  const r = spawnSync(argv[0], argv.slice(1), { env, input: "", encoding: "utf8", timeout: 20000 });
  return r.stdout;
}

describe.each(["/bin/bash", "/bin/zsh"])("in %s", (shell) => {
  const it2 = existsSync(shell) ? it : it.skip;
  it2("finds agents from the login and interactive profiles, and functions are not aliases", () => {
    const commands = ["fixture_agent", "missing_agent", "missing'command;false"];
    const out = run(checkArgv(commands), shell);
    expect(out).toContain("herdr-has:fixture_agent\n");
    expect(out).not.toContain("herdr-has:missing");
    expect(parseCheck(commands, { out })).toEqual(["fixture_agent"]);
  });

  it2("launches the agent with literal arguments", () => {
    const out = run(launchArgv(["fixture_agent", "a 'quoted' task; $(not-a-command)\nnext line", ""]), shell);
    expect(out).toContain("<loaded>\n<a 'quoted' task; $(not-a-command)\nnext line>\n<>\n");
  });
});

it("falls back to sh when there is no SHELL", () => {
  expect(run(checkArgv(["printf"]))).toContain("herdr-has:printf\n");
  expect(run(launchArgv(["/usr/bin/printf", "%s", "literal 'argument'"]))).toContain("literal 'argument'");
});

describe("parsing the check output", () => {
  it("lists the commands that were found, in the order asked", () => {
    const out = "rc greeting\r\nherdr-has:codex\r\nherdr-has:claude\r\n" + complete.replace(/\n/g, "\r\n");
    expect(parseCheck(["claude", "pi", "codex"], { out, code: 0 })).toEqual(["claude", "codex"]);
    expect(parseCheck(["claude"], { out: complete })).toEqual([]);
  });

  it("fails when the probe did not finish or exited badly", () => {
    expect(() => parseCheck(["claude"], { out: "herdr-has:claude\n", code: 0 })).toThrow("could not check installed agents");
    expect(() => parseCheck(["claude"], { out: complete, code: 1 })).toThrow("exit 1");
    expect(() => parseCheck(["claude"], { out: "" })).toThrow();
  });

  it("checkInstalled runs the check argv through the given exec", async () => {
    const seen: string[][] = [];
    const exec = async (argv: string[]) => { seen.push(argv); return { code: 0, out: "herdr-has:claude\nherdr-has:pi\n" + complete }; };
    const { transport } = pair();
    const core = await Core.connect(transport);
    expect(await checkInstalled(core, ["claude", "codex", "pi"], exec)).toEqual(["claude", "pi"]);
    expect(seen).toEqual([checkArgv(["claude", "codex", "pi"])]);
    expect(await checkInstalled(core, [], exec)).toEqual([]);
    expect(seen.length).toBe(1);
  });
});

describe("running through a core terminal", () => {
  it("terminalExec runs the argv, reads the screen until it closes, then cleans up", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.run", () => ({ address: "t3" }));
    peer.on("terminal.attach", (_p, pe) => {
      pe.data(8, "herdr-has:claude\r\n");
      pe.data(8, "\r\nherdr-check-complete\r\n");
      pe.close(8, { reason: "exited", exit_code: 0 });
      return { channel: 8, terminal: {} };
    });
    peer.on("terminal.kill", () => ({}));
    const core = await Core.connect(transport);
    const result = await terminalExec(core)(checkArgv(["claude"]));
    expect(result.code).toBe(0);
    expect(parseCheck(["claude", "codex"], result)).toEqual(["claude"]);
    expect(peer.calls[0].method).toBe("terminal.run");
    expect(peer.calls[0].params.argv).toEqual(checkArgv(["claude"]));
    expect(peer.methods()).toContain("terminal.kill");
  });

  it("checkInstalled on a core uses it by default", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.run", () => ({ address: "t3" }));
    peer.on("terminal.attach", (_p, pe) => {
      pe.data(8, "herdr-has:codex\n\nherdr-check-complete\n");
      pe.close(8, { exit_code: 0 });
      return { channel: 8, terminal: {} };
    });
    peer.on("terminal.kill", () => ({}));
    const core = await Core.connect(transport);
    expect(await checkInstalled(core, ["claude", "codex"])).toEqual(["codex"]);
  });
});

describe("on a machine the core reaches", () => {
  it("the check runs there (terminal.run with on) and its terminal is attached and killed by the forwarded address", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.run", () => ({ address: "mb-air/t4" }));
    peer.on("terminal.attach", (_p, pe) => {
      pe.data(8, "herdr-has:pi\n\nherdr-check-complete\n");
      pe.close(8, { exit_code: 0 });
      return { channel: 8, terminal: {} };
    });
    peer.on("terminal.kill", () => ({}));
    const core = await Core.connect(transport);
    expect(await checkInstalled(core, ["claude", "pi"], undefined, "mb-air")).toEqual(["pi"]);
    expect(peer.calls.find((c) => c.method === "terminal.run")!.params.on).toBe("mb-air");
    expect(peer.calls.find((c) => c.method === "terminal.attach")!.params.terminal).toBe("mb-air/t4");
    await until(() => peer.methods().includes("terminal.kill"));
    expect(peer.calls.find((c) => c.method === "terminal.kill")!.params.terminal).toBe("mb-air/t4");
  });

  it("starts the agent there and returns the address as this core names it", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.run", () => ({ address: "t9" })); // a core that answers with the remote's own address
    const core = await Core.connect(transport);
    expect(await startAgent(core, { program: "claude", cwd: "/x", cols: 80, rows: 24, space: "s-ios", on: "mb-air" })).toBe("mb-air/t9");
    expect(peer.calls[0].params).toMatchObject({ on: "mb-air", labels: { "herdr.seen": "0", "herdr.space": "s-ios" } });
  });

  it("recent folders per target; a forgotten machine takes its targets' with it", () => {
    const store = new MachineStore(null);
    store.add({ id: "host:studio", name: "studio", host: "127.0.0.1", user: "me", port: 22, relayUrl: "wss://r", relayToken: "t" });
    store.rememberFolder("host:studio", "/a");
    store.rememberFolder("host:studio>mb-air", "/b");
    store.replace(store.list());
    expect(store.recentFolders("host:studio>mb-air")).toEqual(["/b"]);
    store.remove("host:studio");
    expect(store.recentFolders("host:studio>mb-air")).toEqual([]);
    expect(store.recentFolders("host:studio")).toEqual([]);
  });
});

describe("starting an agent", () => {
  it("runs the launch wrapper in a kept terminal with the folder, size, env and herdr.seen=0", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.run", () => ({ address: "t12" }));
    const core = await Core.connect(transport);
    const address = await startAgent(core, { program: "claude", cwd: "~/code/api", cols: 60, rows: 30 });
    expect(address).toBe("t12");
    expect(peer.calls[0]).toEqual({
      method: "terminal.run",
      params: {
        argv: launchArgv(["claude"]), cwd: "~/code/api", on: null, keep: true, display: {},
        env: { TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "herdr" },
        labels: { "herdr.seen": "0" }, size: { cols: 60, rows: 30 },
      },
    });
  });

  it("appends the prompt as one argument, uses the shipped command line, and adds the layout labels when asked", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.run", () => ({ address: "t1" }));
    const core = await Core.connect(transport);
    await startAgent(core, { program: "codex", cwd: "", prompt: "  fix the 'tests'; $(rm)  ", cols: 80, rows: 24, space: "s1", tab: "c1" });
    const p = peer.calls[0].params;
    expect(p.argv.slice(4)).toEqual([...AGENT_COMMANDS.codex, "fix the 'tests'; $(rm)"]);
    expect(p.cwd).toBeNull();
    expect(p.labels).toEqual({ "herdr.seen": "0", "herdr.space": "s1", "herdr.tab": "c1" });
    await startAgent(core, { program: "claude", cwd: "/x", prompt: "   ", cols: 80, rows: 24 });
    expect(peer.calls[1].params.argv.slice(4)).toEqual(["claude"]);
    await startAgent(core, { program: "aider", cwd: "/x", cols: 80, rows: 24 });
    expect(peer.calls[2].params.argv.slice(4)).toEqual(["aider"]);
  });

  it("scenario: a missing folder shows the core's error", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.run", () => { throw { rpc: { message: "no such directory: /nope", data: { kind: "spawn_failed", hint: "check the program name and cwd" } } }; });
    const core = await Core.connect(transport);
    await expect(startAgent(core, { program: "claude", cwd: "/nope", cols: 80, rows: 24 })).rejects.toThrow("no such directory: /nope (check the program name and cwd)");
  });

  it("recent folders: both folders offered, the latest first", () => {
    const store = new MachineStore(null);
    store.rememberFolder("m1", "~/code/api");
    store.rememberFolder("m1", "~/code/web");
    expect(store.recentFolders("m1")).toEqual(["~/code/web", "~/code/api"]);
  });

  it("a session that is not connected can't start or check anything", async () => {
    const fake = { connectedCore: undefined } as any;
    await expect(startAgent(fake, { program: "claude", cwd: "/", cols: 1, rows: 1 })).rejects.toThrow("not connected");
  });
});
