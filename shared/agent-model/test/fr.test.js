import { describe, test, expect } from "bun:test";
import { searchArgs, refreshArgs, parseSessions, parseTotal, parseTotalError, parseError, allArgs, facets, accountLabel, sessionAccount, shortDirectories, cycle, ago, turns, terms, hits, mergeMachines, sessionKey, recentArgs, scopeQueries, inScope, SCOPE_REPOS } from "../fr.js";

const cswap = (id) => ({ id, agent: "claude", directory: "/w/app", account: "me@x.io", resume_command: ["cswap", "run", "me@x.io", "--", "--resume", id] });

test("search arguments carry the query, account, agent and page", () => {
  expect(searchArgs("")).toEqual(["--json", "--no-refresh", "--limit", "150"]);
  expect(searchArgs(" api bug ", { account: "me@x.io", agent: "codex", offset: 3, limit: 1, snippet: true })).toEqual([
    "--json", "--no-refresh", "--limit", "1", "--offset", "3", "--agent", "codex", "--snippet", "api bug account:me@x.io",
  ]);
  expect(searchArgs("", { account: "default" }).at(-1)).toBe("account:default");
  expect(refreshArgs()).not.toContain("--no-refresh");
});

test("fr output parses; anything else is empty", () => {
  expect(parseSessions('{"sessions":[{"id":"a"}]}')).toEqual([{ id: "a" }]);
  expect(parseSessions("oops")).toEqual([]);
  expect(parseSessions('{"error":1}')).toEqual([]);
  expect(parseTotal('{"sessions":[],"meta":{"total":42}}')).toBe(42);
  expect(parseTotal("oops")).toBeNull();
  expect(allArgs()).toContain("--all");
});

test("facets, labels and cycling", () => {
  const f = facets([cswap("a"), { agent: "codex", account: "" }, { agent: "claude", account: "default" }]);
  expect(f).toEqual({ accounts: ["me@x.io", "default"], agents: ["claude", "codex"] });
  const g = facets([{ agent: "claude", account: "default", account_label: "me" }, { agent: "claude", account: "me@gmail.com", account_label: "me" }]);
  expect(g.accounts).toEqual(["me"]);
  expect(sessionAccount({ account: "default", account_label: "me" })).toBe("me");
  expect(sessionAccount({ account: "me@gmail.com" })).toBe("me");
  expect(sessionAccount({})).toBe("");
  expect(accountLabel("me@x.io")).toBe("me@x.io");
  expect(accountLabel("me@GMail.com")).toBe("me");
  expect(accountLabel("default")).toBe("default");
  expect(cycle(["a", "b"], null)).toBe("a");
  expect(cycle(["a", "b"], "b")).toBe(null);
  expect(cycle(["a", "b"], null, -1)).toBe("b");
  expect(cycle(["a"], "gone")).toBe("a");
});

test("ages", () => {
  const now = Date.parse("2026-12-07T12:00:00Z");
  expect(ago("2026-12-07T11:59:40Z", now)).toBe("now");
  expect(ago("2026-12-07T11:15:00Z", now)).toBe("45m");
  expect(ago("2026-12-06T12:00:00Z", now)).toBe("1d");
  expect(ago("2026-10-01T12:00:00Z", now)).toBe("2mo");
  expect(ago("bad", now)).toBe("");
});

test("snippets split into turns; keywords are not highlighted", () => {
  expect(turns("...\n» fix it\nplease\n\n  done\n  ok\n\n**why**\n- a\n...")).toEqual([
    { role: "other", text: "..." },
    { role: "user", text: "fix it\nplease" },
    { role: "agent", text: "done\nok\n\n**why**\n- a" },
    { role: "other", text: "..." },
  ]);
  expect(terms("Foo account:me -dir:x bar")).toEqual(["foo", "bar"]);
  expect(hits("a Foo b foo", ["foo"])).toEqual([[2, 5], [8, 11]]);
  expect(hits("abc", [])).toEqual([]);
  expect(hits("foobar", ["foo", "foob"])).toEqual([[0, 4]]);
});

test("directories show their last folder, with parents only while names collide", () => {
  const names = shortDirectories(["/h/w/a/api", "/h/w/b/api", "/h/w/c/web", "/x/a/api", "/b", "/r/b", "", "/h/w/c/web"], "/h");
  expect(names.get("/h/w/c/web")).toBe("web");
  expect(names.get("/h/w/b/api")).toBe("b/api");
  expect(names.get("/h/w/a/api")).toBe("w/a/api");
  expect(names.get("/x/a/api")).toBe("/x/a/api");
  expect(names.get("/b")).toBe("/b");
  expect(names.get("/r/b")).toBe("/r/b");
  expect(names.get("")).toBe("");
  expect(names.size).toBe(7);
});

test("parsers return an empty result with the reason instead of throwing", () => {
  for (const bad of ["oops", "", null, undefined, "[1]", '{"error":"db locked"}', '{"sessions":5}', "warning: x\n{not json"]) {
    const r = parseSessions(bad);
    expect(r).toEqual([]);
    expect(parseError(r)).toBeTruthy();
    expect(Object.keys(r)).toEqual([]);
    expect(parseTotal(bad)).toBeNull();
    expect(parseTotalError(bad)).toBeTruthy();
  }
  expect(parseError(parseSessions('{"error":"db locked"}'))).toContain("db locked");
  expect(parseError(parseSessions('{"sessions":[],"unknown":{"x":1}}'))).toBeNull();
  expect(parseTotalError('{"sessions":[],"meta":{"total":3,"new":1}}')).toBeNull();
  expect(parseTotalError('{"sessions":[]}')).toBeTruthy();
});

describe("across machines", () => {
  const s = (id, timestamp) => ({ id, timestamp });
  const mac = { machine: "mac", sessions: [s("m1", "2026-01-01T00:00:00Z"), s("m2", "2026-03-01T00:00:00Z")], total: 10 };
  const vps = { machine: "vps", sessions: [s("v1", "2026-02-01T00:00:00Z"), s("v2", "2026-02-02T00:00:00Z")], total: 5 };

  test("sessions carry their machine; the total adds up", () => {
    const r = mergeMachines([mac, vps]);
    expect(r.sessions.map((x) => [x.machine, x.id])).toContainEqual(["vps", "v1"]);
    expect(r.total).toBe(15);
    expect(mac.sessions[0].machine).toBeUndefined();
  });

  test("with a query, results interleave by rank, ties by time", () => {
    const r = mergeMachines([mac, vps], { query: "api" });
    expect(r.sessions.map((x) => x.id)).toEqual(["v1", "m1", "m2", "v2"]);
  });

  test("without a query, newest first", () => {
    expect(mergeMachines([mac, vps]).sessions.map((x) => x.id)).toEqual(["m2", "v2", "v1", "m1"]);
    expect(mergeMachines([mac, vps], { query: "  " }).sessions.map((x) => x.id)).toEqual(["m2", "v2", "v1", "m1"]);
  });

  test("a machine that has not answered is left out; merging again adds it", () => {
    const partial = mergeMachines([mac]);
    expect(partial.sessions.every((x) => x.machine === "mac")).toBe(true);
    expect(partial.total).toBe(10);
    expect(mergeMachines([mac, vps]).sessions.length).toBe(4);
    expect(mergeMachines([])).toEqual({ sessions: [], total: 0 });
    expect(mergeMachines([{ machine: "a", sessions: [s("x", "")] }]).total).toBe(1);
  });

  test("the same id on two machines gives two keys", () => {
    expect(sessionKey("mac", "abc")).not.toBe(sessionKey("vps", "abc"));
    expect(sessionKey("mac", "abc")).toBe(sessionKey("mac", "abc"));
  });
});

test("recentArgs asks for the sessions of the last N days, nothing filtered", () => {
  expect(recentArgs()).toEqual(["--json", "--no-refresh", "--all", "date:<14d"]);
  expect(recentArgs(28)).toEqual(["--json", "--no-refresh", "--all", "date:<28d"]);
  expect(recentArgs(3.9)).toEqual(["--json", "--no-refresh", "--all", "date:<3d"]);
  expect(recentArgs(0)).toEqual(recentArgs(14));
  expect(recentArgs(NaN)).toEqual(recentArgs(14));
  expect(recentArgs().join(" ")).not.toContain("--agent");
});

test("recentArgs output parses like any fr output", () => {
  const out = JSON.stringify({ schema_version: 1, sessions: [cswap("a"), cswap("b")] });
  expect(parseSessions(out).map((s) => s.id)).toEqual(["a", "b"]);
  expect(parseError(parseSessions("not json"))).toContain("not JSON");
});

describe("card scope", () => {
  test("one dir: query per repo, no date limit, the typed text after it", () => {
    const { queries, extra } = scopeQueries({ repos: ["/w/drift", "/w/api"], names: ["drift", "api"] }, " login ");
    expect(queries).toEqual([
      ["--json", "--no-refresh", "--limit", "150", "dir:drift login"],
      ["--json", "--no-refresh", "--limit", "150", "dir:api login"],
    ]);
    expect(queries.flat().some((a) => a.includes("date:"))).toBe(false);
    expect(extra).toBeNull();
    expect(scopeQueries({ repos: ["/w/drift"], names: ["drift"] }, "").queries[0].at(-1)).toBe("dir:drift");
    expect(scopeQueries({ repos: ["/w/drift"], names: ["drift"] }, "x", { account: "me", offset: 5 }).queries[0]).toContain("--offset");
  });
  test("names default to the repo folder's name; duplicates collapse; no scope gives no queries", () => {
    expect(scopeQueries({ repos: ["/w/a", "/w/a"], names: [] }, "q").queries).toHaveLength(1);
    expect(scopeQueries({ repos: ["/w/a"], names: [] }, "q").queries[0].at(-1)).toBe("dir:a q");
    expect(scopeQueries(null, "q")).toEqual({ queries: [], extra: null });
  });
  test("more than 8 repos: the first 8 are searched, the rest are reported", () => {
    const repos = Array.from({ length: 11 }, (_, i) => `/w/r${i}`);
    const { queries, extra } = scopeQueries({ repos, names: repos.map((r) => r.slice(3)) }, "q");
    expect(SCOPE_REPOS).toBe(8);
    expect(queries).toHaveLength(8);
    expect(extra).toEqual({ repos: repos.slice(8), names: ["r8", "r9", "r10"] });
  });
  test.each([
    ["/w/drift", true], ["/w/.ez/drift/fix-login", true], ["/w/drift/.claude/worktrees/abc", true],
    ["/w/drift-tools", false], ["/w/other/drift", false], ["/w/.ez/drift-tools/x", false], ["", false],
  ])("inScope %s -> %p (paths of gone folders)", (directory, want) => {
    expect(inScope({ directory }, { repos: ["/w/drift"] })).toBe(want);
  });
  test("a checkout git knows is the repo it names; no scope keeps everything", () => {
    const repoOf = (f) => (f === "/elsewhere/wt" ? "/w/drift/.git" : null);
    expect(inScope({ directory: "/elsewhere/wt" }, { repos: ["/w/drift"] }, repoOf)).toBe(true);
    expect(inScope({ directory: "/anything" }, null)).toBe(true);
  });
});
