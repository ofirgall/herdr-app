import { beforeEach, describe, expect, it } from "vitest";
import { chatsCache, ChatsCache, chatsFeature, REFRESH_MS } from "../../src/data/chats.ts";
import type { CommandRunner } from "../../src/runner.ts";
import { emptyMachine } from "../helpers.ts";
import { dataHost, execScript, type DataHostOptions } from "./helpers.ts";

beforeEach(() => chatsCache.clear());

const FR_OK = "fr 2.20.0\n";
const session = (id: string, extra: Record<string, unknown> = {}) => ({
  id, agent: "claude", directory: "/w/app", account: "default", title: `chat ${id}`, message_count: 4,
  resume_command: ["claude", "--resume", id], ...extra,
});
const out = (sessions: unknown[], total = sessions.length) => JSON.stringify({ sessions, meta: { total } });

/** A local runner: `fr --version` and a handler for the other fr runs; every call recorded as argv. */
function localRunner(handler: (args: string[]) => string | { code: number; stdout?: string; stderr?: string } | null, version: string | null = FR_OK) {
  const calls: string[][] = [];
  const run: CommandRunner = async (cmd, args) => {
    if (cmd === "fr" && args[0] === "--version") {
      return version === null ? { code: null, stdout: "", stderr: "", error: "ENOENT" } : { code: 0, stdout: version, stderr: "" };
    }
    if (cmd !== "fr") return { code: null, stdout: "", stderr: "", error: "ENOENT" };
    calls.push(args);
    const r = handler(args);
    if (r === null) return { code: null, stdout: "", stderr: "", error: "ENOENT" };
    return typeof r === "string" ? { code: 0, stdout: r, stderr: "" } : { code: r.code, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  };
  return Object.assign(run, { calls, searches: () => calls.filter((a) => a.includes("--no-refresh")), refreshes: () => calls.filter((a) => !a.includes("--no-refresh")) });
}

const withRemote = (state = "connected"): DataHostOptions["machine"] => ({ ...emptyMachine(), remotes: [{ name: "devbox", state }] });

describe("GET /api/chats", () => {
  it("passes keyword text to fr unchanged as one argument and tags sessions with the machine", async () => {
    const runner = localRunner(() => out([session("a", { snippet: "x".repeat(900) })], 7));
    const h = await dataHost({ runner, features: [chatsFeature] });
    const r = await h.get(`/api/chats?q=${encodeURIComponent("dir:herdr agent:claude pairing")}&agent=claude&offset=3`);
    expect(r.status).toBe(200);
    expect(runner.searches()).toEqual([["--json", "--no-refresh", "--limit", "150", "--offset", "3", "--agent", "claude", "dir:herdr agent:claude pairing"]]);
    expect(r.json.machine).toBe("testbox");
    expect(r.json.total).toBe(7);
    expect(r.json.sessions[0]).toMatchObject({ id: "a", machine: "testbox", terminal: null, title: "chat a", account: "default" });
    expect(r.json.sessions[0].snippet.length).toBe(400);
    expect(r.json.facets).toEqual({ accounts: ["default"], agents: ["claude"] });
    expect(chatsCache.get("testbox", "a")?.title).toBe("chat a");
  });

  it("sets terminal from this machine's terminals only; a remote terminal with the same transcript name does not match", async () => {
    const m = withRemote();
    const term = (address: string, transcript: string, machine?: string) =>
      ({ address, state: "live", title: "t", labels: { "claude.transcript": transcript }, turn: 0, cols: 80, rows: 24, pid: 1, cwd: "/", argv: [], kind: "agent", ...(machine ? { machine } : {}) }) as never;
    m!.terminals = [term("t9", "/home/a/.claude/projects/x/abc.jsonl"), term("devbox/t3", "/home/b/.claude/projects/x/zzz.jsonl", "devbox"), term("devbox/t4", "/home/b/.claude/projects/x/abc.jsonl", "devbox")];
    const runner = localRunner(() => out([session("abc"), session("zzz")]));
    const h = await dataHost({ machine: m, runner, features: [chatsFeature] });
    const local = await h.get("/api/chats?q=abc");
    expect(local.json.sessions.map((s: any) => [s.id, s.terminal])).toEqual([["abc", "t9"], ["zzz", null]]);

    const remote = await dataHost({
      machine: m, features: [chatsFeature], runner: localRunner(() => null),
      scripts: { "machine.exec": execScript({ "on:devbox fr --version": FR_OK, [`on:devbox fr --json --limit 1`]: "{}", "on:devbox fr --json --no-refresh --limit 150 abc": out([session("abc"), session("zzz")]) }) },
    });
    const r = await remote.get("/api/chats?machine=devbox&q=abc");
    expect(r.status).toBe(200);
    expect(r.json.sessions.map((s: any) => [s.id, s.terminal])).toEqual([["abc", "devbox/t4"], ["zzz", "devbox/t3"]]);
    // a local terminal t9 with the same transcript name never matches a devbox result
    expect(r.json.sessions.every((s: any) => s.terminal !== "t9")).toBe(true);
  });

  it("core records carry no machine field: the machine comes from the address, so a remote terminal never counts as local", async () => {
    const m = withRemote();
    const term = (address: string, transcript: string) =>
      ({ address, state: "live", title: "t", labels: { "claude.transcript": transcript }, turn: 0, cols: 80, rows: 24, pid: 1, cwd: "/", argv: [], kind: "agent" }) as never;
    m!.terminals = [term("devbox/t4", "/home/b/.claude/projects/x/abc.jsonl")];
    const h = await dataHost({ machine: m, features: [chatsFeature], runner: localRunner(() => out([session("abc")])) });
    expect((await h.get("/api/chats?q=abc")).json.sessions[0].terminal).toBeNull();
    const remote = await dataHost({
      machine: m, features: [chatsFeature], runner: localRunner(() => null),
      scripts: { "machine.exec": execScript({ "on:devbox fr --version": FR_OK, "on:devbox fr --json --limit 1": "{}", "on:devbox fr --json --no-refresh --limit 150 abc": out([session("abc")]) }) },
    });
    expect((await remote.get("/api/chats?machine=devbox&q=abc")).json.sessions[0].terminal).toBe("devbox/t4");
  });

  it("refreshes each machine's index at most once a minute", async () => {
    const runner = localRunner(() => out([]));
    const h = await dataHost({ machine: withRemote(), runner, features: [chatsFeature], scripts: { "machine.exec": execScript({ "on:devbox fr --version": FR_OK }) } });
    await h.get("/api/chats?q=a");
    await h.get("/api/chats?q=b");
    await Promise.all([h.get("/api/chats?q=c"), h.get("/api/chats?q=d")]);
    expect(runner.refreshes()).toEqual([["--json", "--limit", "1"]]);
    expect(runner.searches().length).toBe(4);
    await h.get("/api/chats?machine=devbox&q=a");
    await h.get("/api/chats?machine=devbox&q=b");
    const devRefresh = h.core.callsOf("machine.exec").filter((p) => p.on === "devbox" && p.argv.includes("--limit") && !p.argv.includes("--no-refresh"));
    expect(devRefresh.length).toBe(1);
    expect(REFRESH_MS).toBe(60_000);
  });

  it("a remote search goes through machine.exec with on, the machine's fr path and a 20 s timeout", async () => {
    const h = await dataHost({
      machine: withRemote(), features: [chatsFeature], runner: localRunner(() => null),
      scripts: { "machine.exec": execScript({ "on:devbox fr --version": FR_OK, "on:devbox fr --json --limit 1": "{}", "on:devbox fr --json --no-refresh --limit 150 pairing": out([session("r1")], 1) }) },
    });
    const r = await h.get("/api/chats?machine=devbox&q=pairing");
    expect(r.status).toBe(200);
    expect(r.json.sessions[0]).toMatchObject({ id: "r1", machine: "devbox" });
    const call = h.core.callsOf("machine.exec").find((p) => p.argv.includes("--no-refresh"))!;
    expect(call).toMatchObject({ on: "devbox", argv: ["fr", "--json", "--no-refresh", "--limit", "150", "pairing"], timeout: 20 });
    expect(chatsCache.get("devbox", "r1")?.machine).toBe("devbox");
    expect(chatsCache.get("testbox", "r1")).toBeUndefined();
  });

  it("503 unavailable fr with the hint when fr is missing here; a machine that has it still answers", async () => {
    const h = await dataHost({
      machine: withRemote(), features: [chatsFeature], runner: localRunner(() => null, null),
      scripts: { "machine.exec": execScript({ "on:devbox fr --version": FR_OK, "on:devbox fr --json --limit 1": "{}", "on:devbox fr --json --no-refresh --limit 150": out([session("r1")]) }) },
    });
    const here = await h.get("/api/chats");
    expect(here.status).toBe(503);
    expect(here.json).toMatchObject({ unavailable: "fr", machine: "testbox" });
    expect(here.json.error).toMatch(/fr/);
    const there = await h.get("/api/chats?machine=devbox");
    expect(there.status).toBe(200);
  });

  it("503 unavailable fr with that machine's hint when fr is too old there; this computer still answers", async () => {
    const h = await dataHost({
      machine: withRemote(), features: [chatsFeature], runner: localRunner(() => out([session("a")])),
      scripts: { "machine.exec": execScript({ "on:devbox fr --version": "fr 2.9.0\n" }) },
    });
    const there = await h.get("/api/chats?machine=devbox");
    expect(there.status).toBe(503);
    expect(there.json).toMatchObject({ unavailable: "fr", machine: "devbox" });
    expect(there.json.error).toMatch(/2\.9\.0|older/);
    expect((await h.get("/api/chats")).status).toBe(200);
  });

  it("503 unavailable machine for an unreachable machine; 404 for an unknown one; no machine.exec either way", async () => {
    const h = await dataHost({ machine: withRemote("unavailable"), features: [chatsFeature], runner: localRunner(() => out([])) });
    const r = await h.get("/api/chats?machine=devbox");
    expect(r.status).toBe(503);
    expect(r.json).toEqual({ unavailable: "machine", machine: "devbox", error: "devbox is not connected" });
    expect((await h.get("/api/chats?machine=nowhere")).status).toBe(404);
    expect(h.core.callsOf("machine.exec")).toEqual([]);
  });

  it("rejects a bad offset", async () => {
    const h = await dataHost({ runner: localRunner(() => out([])), features: [chatsFeature] });
    expect((await h.get("/api/chats?offset=-1")).status).toBe(400);
    expect((await h.get("/api/chats?offset=x")).status).toBe(400);
  });
});

describe("ChatsCache", () => {
  it("keeps 500 sessions keyed by machine and id, least recently used out first", () => {
    const c = new ChatsCache();
    for (let i = 0; i < 500; i++) c.set({ id: `s${i}`, machine: "m", terminal: null, account: "", at: null });
    expect(c.size).toBe(500);
    c.get("m", "s0"); // refresh the oldest
    c.set({ id: "new", machine: "m", terminal: null, account: "", at: null });
    expect(c.size).toBe(500);
    expect(c.get("m", "s0")).toBeDefined();
    expect(c.get("m", "s1")).toBeUndefined();
    c.set({ id: "s0", machine: "other", terminal: null, account: "", at: null });
    expect(c.get("other", "s0")?.machine).toBe("other");
    expect(c.get("m", "s0")?.machine).toBe("m");
  });
});

describe("GET /api/chats/:machine/:id", () => {
  const snippet = "» fix the pairing bug\n\n  Sure, looking at pair.ts now.\n\nIt compares the key.\n\n» thanks";

  /** The list search puts rows in the LRU; the preview search answers the snippet for one row. */
  function runnerFor(previewSnippet: string, previewId = "b") {
    return localRunner((args) => {
      if (args.includes("--snippet")) return out([session(previewId, { snippet: previewSnippet })]);
      return out([session("a"), session("b")]);
    });
  }

  it("answers the user and agent turns of the row, header from the LRU", async () => {
    const runner = runnerFor(snippet);
    const h = await dataHost({ runner, features: [chatsFeature] });
    await h.get("/api/chats?q=pairing");
    const r = await h.get("/api/chats/testbox/b?q=pairing&offset=1");
    expect(r.status).toBe(200);
    expect(runner.calls.find((a) => a.includes("--snippet"))).toEqual(["--json", "--no-refresh", "--limit", "1", "--offset", "1", "--snippet", "pairing"]);
    expect(r.json).toMatchObject({ machine: "testbox", id: "b", title: "chat b", agent: "claude", account: "default", directory: "/w/app", truncated: false });
    expect(r.json.turns).toEqual([
      { role: "user", text: "fix the pairing bug" },
      { role: "agent", text: "Sure, looking at pair.ts now.\n\nIt compares the key." },
      { role: "user", text: "thanks" },
    ]);
  });

  it("keeps the ... where fr cut text, and cuts long text with truncated", async () => {
    const cut = `...\n» ${"y".repeat(9000)}\n  tail\n...`;
    const h = await dataHost({ runner: runnerFor(cut), features: [chatsFeature] });
    await h.get("/api/chats?q=pairing");
    const r = await h.get("/api/chats/testbox/b?q=pairing&offset=1");
    expect(r.json.turns[0]).toEqual({ role: "other", text: "..." });
    expect(r.json.turns[1].text.length).toBe(8000 - 3);
    expect(r.json.truncated).toBe(true);
    const short = await dataHost({ runner: runnerFor("» hi\n\n  hello\n..."), features: [chatsFeature] });
    await short.get("/api/chats?q=hi");
    const s = await short.get("/api/chats/testbox/b?q=hi&offset=1");
    expect(s.json.turns.at(-1)).toEqual({ role: "other", text: "..." });
    expect(s.json.truncated).toBe(false);
  });

  it("a remote machine's preview goes through machine.exec with on", async () => {
    const h = await dataHost({
      machine: withRemote(), features: [chatsFeature], runner: localRunner(() => null),
      scripts: { "machine.exec": execScript({
        "on:devbox fr --version": FR_OK, "on:devbox fr --json --limit 1": "{}",
        "on:devbox fr --json --no-refresh --limit 150 q": out([session("r1")]),
        "on:devbox fr --json --no-refresh --limit 1 --snippet q": out([session("r1", { snippet: "» hello\n\n  hi there" })]),
      }) },
    });
    await h.get("/api/chats?machine=devbox&q=q");
    const r = await h.get("/api/chats/devbox/r1?q=q&offset=0");
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ machine: "devbox", id: "r1", turns: [{ role: "user", text: "hello" }, { role: "agent", text: "hi there" }] });
    expect(h.core.callsOf("machine.exec").some((p) => p.on === "devbox" && p.argv.includes("--snippet"))).toBe(true);
  });

  it("404 for an id found on another machine only, an id not in the LRU, and a different id at that offset", async () => {
    const h = await dataHost({ machine: withRemote(), runner: runnerFor(snippet, "other"), features: [chatsFeature], scripts: { "machine.exec": execScript({ "on:devbox fr --version": FR_OK }) } });
    await h.get("/api/chats?q=pairing");
    expect((await h.get("/api/chats/devbox/b?q=pairing&offset=1")).status).toBe(404); // b is only on testbox
    expect((await h.get("/api/chats/testbox/zzz?q=pairing&offset=1")).status).toBe(404); // not in the LRU
    expect((await h.get("/api/chats/testbox/b?q=pairing&offset=1")).status).toBe(404); // another id at the offset
    expect((await h.get("/api/chats/nowhere/b?offset=1")).status).toBe(404);
  });

  it("503 unavailable fr without fr on that machine", async () => {
    const h = await dataHost({ machine: withRemote(), runner: localRunner(() => null), features: [chatsFeature], scripts: { "machine.exec": execScript({}) } });
    chatsCache.set({ id: "r1", machine: "devbox", terminal: null, account: "", at: null });
    const r = await h.get("/api/chats/devbox/r1?offset=0");
    expect(r.status).toBe(503);
    expect(r.json).toMatchObject({ unavailable: "fr", machine: "devbox" });
  });
});

describe("GET /api/chats/recent", () => {
  const SH = "sh";
  /** localRunner plus the git shell: answers one line per folder from `repos` (a folder not in it: no answer). */
  function withGit(handler: (args: string[]) => string | null, repos: Record<string, string>) {
    const inner = localRunner(handler);
    const shells: string[][] = [];
    const run: CommandRunner = async (cmd, args, opts) => {
      if (cmd === SH && args[0] === "-c") {
        shells.push(args.slice(3));
        return { code: 0, stdout: args.slice(3).map((d) => repos[d] ?? "").join("\n") + "\n", stderr: "" };
      }
      return inner(cmd, args, opts);
    };
    return Object.assign(run, { calls: inner.calls, searches: inner.searches, refreshes: inner.refreshes, shells });
  }

  it("lists every session of the window with the repo of each existing folder, and refreshes first", async () => {
    const runner = withGit(() => out([session("a", { directory: "/w/app" }), session("b", { directory: "/w/.ez/app/x" }), session("c", { agent: "codex", directory: "/tmp/scratch" })]), { "/w/app": "/w/app/.git", "/w/.ez/app/x": "!" });
    const h = await dataHost({ runner, features: [chatsFeature] });
    const r = await h.get("/api/chats/recent");
    expect(r.status).toBe(200);
    expect(runner.refreshes()).toEqual([["--json", "--limit", "1"]]);
    expect(runner.searches()).toEqual([["--json", "--no-refresh", "--all", "date:<14d"]]);
    expect(r.json).toMatchObject({ machine: "testbox", days: 14, total: 3, lineage: "" });
    expect(r.json.sessions.map((s: any) => [s.id, s.agent, s.machine])).toEqual([["a", "claude", "testbox"], ["b", "claude", "testbox"], ["c", "codex", "testbox"]]);
    expect(r.json.repos).toEqual({ "/w/app": "/w/app/.git" });
    expect(r.json.gone).toEqual(["/w/.ez/app/x"]);
    expect(runner.shells).toHaveLength(1);
    expect(chatsCache.get("testbox", "b")?.directory).toBe("/w/.ez/app/x");
  });

  it("passes days to fr, and rejects a bad one", async () => {
    const runner = withGit(() => out([]), {});
    const h = await dataHost({ runner, features: [chatsFeature] });
    expect((await h.get("/api/chats/recent?days=45")).json.days).toBe(45);
    expect(runner.searches().at(-1)).toEqual(["--json", "--no-refresh", "--all", "date:<45d"]);
    for (const bad of ["0", "x", "1.5", "99999"]) expect((await h.get(`/api/chats/recent?days=${bad}`)).status).toBe(400);
  });

  it("is cached: the second call within a minute refreshes fr and asks git once", async () => {
    const runner = withGit(() => out([session("a", { directory: "/w/app" })]), { "/w/app": "/w/app/.git" });
    const h = await dataHost({ runner, features: [chatsFeature] });
    await h.get("/api/chats/recent");
    const again = await h.get("/api/chats/recent");
    expect(again.json.repos).toEqual({ "/w/app": "/w/app/.git" });
    expect(runner.refreshes()).toHaveLength(1);
    expect(runner.searches()).toHaveLength(2);
    expect(runner.shells).toHaveLength(1);
    expect(REFRESH_MS).toBe(60_000);
  });

  it("503 for an unreachable machine and for a missing fr; 404 for an unknown machine", async () => {
    const away = await dataHost({ machine: withRemote("unavailable"), features: [chatsFeature], runner: localRunner(() => out([])) });
    const r = await away.get("/api/chats/recent?machine=devbox");
    expect(r.status).toBe(503);
    expect(r.json).toEqual({ unavailable: "machine", machine: "devbox", error: "devbox is not connected" });
    expect((await away.get("/api/chats/recent?machine=nowhere")).status).toBe(404);
    const noFr = await dataHost({ features: [chatsFeature], runner: localRunner(() => null, null) });
    const n = await noFr.get("/api/chats/recent");
    expect(n.status).toBe(503);
    expect(n.json).toMatchObject({ unavailable: "fr", machine: "testbox" });
  });

  it("runs on a remote machine through machine.exec, with its lineage file and one git shell", async () => {
    const tsv = "kid\tparent\t1700000000000\t\t\n";
    const h = await dataHost({
      machine: withRemote(), features: [chatsFeature], runner: localRunner(() => null),
      scripts: {
        "machine.exec": (p: any) => {
          const k = `on:${p.on} ${p.argv.join(" ")}`;
          if (k === "on:devbox fr --version") return FR_OK;
          if (k === "on:devbox fr --json --limit 1") return "{}";
          if (k === "on:devbox fr --json --no-refresh --all date:<14d") return out([session("kid", { directory: "/home/b/app" })]);
          if (p.argv[0] === "sh" && p.argv[2]?.includes("XDG_STATE_HOME")) return "/home/b\n";
          if (p.argv[0] === "sh") return "/home/b/app/.git\n";
          return { code: 127, stdout: "", stderr: "" };
        },
        "file.read": (p: any) => (p.on === "devbox" && p.path.endsWith("claude-forks.tsv") ? tsv : ""),
      },
    });
    const r = await h.get("/api/chats/recent?machine=devbox");
    expect(r.status).toBe(200);
    expect(r.json.repos).toEqual({ "/home/b/app": "/home/b/app/.git" });
    expect(r.json.lineage).toBe(tsv);
    expect(h.core.callsOf("file.read")).toEqual([{ path: "/home/b/.local/state/herdr-app/claude-forks.tsv", on: "devbox" }]);
    expect(r.json.sessions[0]).toMatchObject({ id: "kid", machine: "devbox" });
    expect(h.core.callsOf("machine.exec").filter((c) => c.argv[0] === "sh" && c.argv[1] === "-c" && c.argv.includes("/home/b/app"))).toHaveLength(1);
  });
});

describe("GET /api/chats with a card's scope (repo keys)", () => {
  /** fr answers by the `dir:<name>` of the query (substring, as fr does); git answers `repos` for a folder that exists. */
  function scopedRunner(all: Record<string, unknown>[], repos: Record<string, string>) {
    const inner = localRunner((args) => {
      const q = args.at(-1) ?? "";
      const dir = /^dir:(\S+)/.exec(q)?.[1];
      return out(all.filter((s) => !dir || String(s.directory).includes(dir)));
    });
    const run: CommandRunner = async (cmd, args, opts) => {
      if (cmd === "sh" && args[0] === "-c") return { code: 0, stdout: args.slice(3).map((d) => repos[d] ?? "").join("\n") + "\n", stderr: "" };
      return inner(cmd, args, opts);
    };
    return Object.assign(run, { searches: inner.searches });
  }
  const at = (d: string) => `2026-0${d}T10:00:00Z`;
  const ALL = [
    session("a", { directory: "/w/drift", at: at("3-01") }),
    session("b", { directory: "/w/.ez/drift/fix-login", at: at("5-01") }),
    session("c", { directory: "/w/drift-tools", at: at("4-01") }),
    session("d", { directory: "/w/api", at: at("1-01") }),
    session("e", { directory: "/w/drift/.claude/worktrees/x", at: at("2-01") }),
  ];
  const REPOS = { "/w/drift": "/w/drift/.git", "/w/drift-tools": "/w/drift-tools/.git", "/w/api": "/w/api/.git" };
  const url = (extra: string) => `/api/chats?${extra}`;
  const ids = (r: any) => r.json.sessions.map((s: any) => s.id);

  it("a repo: one dir: search with no date limit, worktrees included, newest first", async () => {
    const runner = scopedRunner(ALL, REPOS);
    const h = await dataHost({ runner, features: [chatsFeature] });
    const r = await h.get(url("q=login&repo=%2Fw%2Fdrift&name=drift"));
    expect(r.status).toBe(200);
    expect(runner.searches()).toEqual([["--json", "--no-refresh", "--limit", "150", "dir:drift login"]]);
    expect(ids(r)).toEqual(["b", "a", "e"]); // c (drift-tools) is not drift
    expect(r.json.total).toBe(3);
    expect(r.json.extra).toBeNull();
  });

  it("a false substring hit (drift-tools for drift) is dropped, also when git knows its folder", async () => {
    const h = await dataHost({ runner: scopedRunner(ALL, REPOS), features: [chatsFeature] });
    const r = await h.get(url("repo=%2Fw%2Fdrift&name=drift"));
    expect(ids(r)).not.toContain("c");
    const tools = await h.get(url("repo=%2Fw%2Fdrift-tools&name=drift-tools"));
    expect(ids(tools)).toEqual(["c"]);
  });

  it("a user group: one search per repo, merged by recency without duplicates", async () => {
    const runner = scopedRunner(ALL, REPOS);
    const h = await dataHost({ runner, features: [chatsFeature] });
    const r = await h.get(url("repo=%2Fw%2Fdrift&name=drift&repo=%2Fw%2Fapi&name=api"));
    expect(runner.searches().map((a) => a.at(-1))).toEqual(["dir:drift", "dir:api"]);
    expect(ids(r)).toEqual(["b", "a", "e", "d"]);
  });

  it("repos beyond the cap of 8 are answered as extra, not searched", async () => {
    const runner = scopedRunner([], {});
    const h = await dataHost({ runner, features: [chatsFeature] });
    const q = Array.from({ length: 10 }, (_, i) => `repo=%2Fw%2Fr${i}&name=r${i}`).join("&");
    const r = await h.get(url(q));
    expect(runner.searches()).toHaveLength(8);
    expect(r.json.extra).toEqual({ repos: ["/w/r8", "/w/r9"], names: ["r8", "r9"] });
  });

  it("scope removed: the same search is unscoped, one page of everything, no extra field", async () => {
    const runner = scopedRunner(ALL, REPOS);
    const h = await dataHost({ runner, features: [chatsFeature] });
    const r = await h.get(url("q=login"));
    expect(runner.searches()).toEqual([["--json", "--no-refresh", "--limit", "150", "login"]]);
    expect(ids(r)).toEqual(["a", "b", "c", "d", "e"]);
    expect(r.json).not.toHaveProperty("extra");
  });

  it("pages by offset over the merged list, and rejects too many or bad repos", async () => {
    const h = await dataHost({ runner: scopedRunner(ALL, REPOS), features: [chatsFeature] });
    expect(ids(await h.get(url("repo=%2Fw%2Fdrift&name=drift&offset=1")))).toEqual(["a", "e"]);
    const many = Array.from({ length: 51 }, (_, i) => `repo=%2Fw%2Fr${i}`).join("&");
    expect((await h.get(url(many))).status).toBe(400);
    expect((await h.get(url("repo=%0A"))).status).toBe(400);
  });
});
