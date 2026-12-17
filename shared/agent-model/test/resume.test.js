import { test, expect } from "bun:test";
import { parseModes, plan, runningTerminal, sessionsFile } from "../resume.js";

const cswap = (id) => ({ id, agent: "claude", directory: "/w/app", account: "me@x.io", resume_command: ["cswap", "run", "me@x.io", "--", "--resume", id] });

test("a running session is focused, not opened again", () => {
  const terminals = [{ address: "t9", labels: { "claude.transcript": "/p/-w-app/abc.jsonl" } }];
  expect(plan(cswap("abc"), { terminals })).toEqual({ focus: "t9" });
});

test("sidekick and unrecorded Claude sessions reopen under kv, bare ones as fr runs them", () => {
  const modes = parseModes("abc\tsidekick\nbare1\tbare\nbare1\tsidekick\n");
  expect(plan(cswap("abc"), { modes })).toEqual({ folder: "/w/app", argv: ["kv", "--ai", "--", "cswap", "me@x.io", "--resume", "abc"] });
  expect(plan(cswap("new"), { modes }).argv.slice(0, 3)).toEqual(["kv", "--ai", "--"]);
  expect(plan(cswap("bare1"), { modes }).argv).toEqual(cswap("bare1").resume_command);
  const env = { id: "e", directory: "/w", resume_command: ["env", "-u", "CLAUDE_CONFIG_DIR", "claude", "--resume", "e"] };
  expect(plan(env).argv).toEqual(["kv", "--ai", "--", "claude", "--resume", "e"]);
  const plain = { id: "p", directory: "/w", resume_command: ["claude", "--dangerously-skip-permissions", "--resume", "p"] };
  expect(plan(plain).argv).toEqual(["kv", "--ai", "--", "claude", "--dangerously-skip-permissions", "--resume", "p"]);
});

test("other agents keep fr's command; a missing folder opens in home", () => {
  const codex = { id: "c", agent: "codex", directory: "/gone", resume_command: ["codex", "resume", "c"] };
  expect(plan(codex, { folderExists: () => false, home: "/h" })).toEqual({ folder: "/h", argv: ["codex", "resume", "c"] });
  expect(plan({ resume_command: [] })).toBeNull();
});


test("parseModes: first row wins, blank lines and bare ids are skipped", () => {
  expect(parseModes("a\tsidekick\nb\tbare\n\n")).toEqual(new Map([["a", "sidekick"], ["b", "bare"]]));
  expect(parseModes("x\tbare\nx\tsidekick\nlone\n")).toEqual(new Map([["x", "bare"]]));
  expect(parseModes(null)).toEqual(new Map());
});

test("a machine's session modes file", () => {
  expect(sessionsFile("/home/me/.local/state")).toBe("/home/me/.local/state/herdr-app/claude-sessions.tsv");
  expect(sessionsFile("/s/")).toBe("/s/herdr-app/claude-sessions.tsv");
});

test("a running session on another machine is not this machine's", () => {
  const label = { "claude.transcript": "/p/-w-app/abc.jsonl" };
  const terminals = [{ address: "vps/t1", machine: "vps", labels: label }, { address: "t9", labels: label }];
  expect(runningTerminal("abc", terminals)).toBe("t9");
  expect(runningTerminal("abc", terminals, { machine: "vps" })).toBe("vps/t1");
  expect(runningTerminal("abc", [terminals[0]])).toBeNull();
  expect(runningTerminal("abc", [terminals[1]], { machine: "vps" })).toBeNull();
  expect(plan(cswap("abc"), { terminals: [terminals[0]] }).focus).toBeUndefined();
  expect(plan(cswap("abc"), { terminals, machine: "vps" })).toEqual({ focus: "vps/t1" });
  expect(plan(cswap("abc"), { terminals: [terminals[1]], machine: "vps" }).argv[0]).toBe("kv");
});
