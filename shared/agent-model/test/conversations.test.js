import { describe, expect, test } from "bun:test";
import { build, cardStrip, repoGroup, runningOrder, stepChats, PER_GROUP } from "../conversations.js";
import * as d from "../conversations-doc.js";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const DAY = 86400000;
const iso = (daysAgo) => new Date(NOW - daysAgo * DAY).toISOString();

const sess = (id, o = {}) => ({
  id, agent: "claude", title: `chat ${id}`, directory: "/w/app", timestamp: iso(1), message_count: 5,
  resume_command: ["claude", "--resume", id], ...o,
});
const term = (address, id, o = {}) => ({ address, status: "idle", session: id ? { agent: "claude", id } : undefined, program: { agent: true }, title: "", labels: {}, ...o });
const mach = (o = {}) => ({ name: "mac", online: true, terminals: [], sessions: [], lineage: [], doc: null, repoOf: () => null, ...o });
const run = (machines, o = {}) => build({ machines, now: NOW, ...o });
const card = (r, title) => r.cards.find((c) => c.title === title);
const chats = (c) => c.rows.filter((r) => r.kind === "chat");
const keys = (c) => chats(c).map((r) => r.key);
// Closed chats sit behind "Show more" and a repo card needs a running chat. Scenarios about how closed chats
// are grouped, nested and ordered reveal them all (ALL) and keep the repo drawn with a running anchor chat
// (live) that the assertions then leave out (closed).
const ALL = new Proxy({}, { get: () => 999 });
const live = (folder = "/w/app") => term(`t-live-${folder}`, `live-${folder}`, { folder });
const closed = (c) => chats(c).filter((r) => !r.running);
const closedKeys = (c) => closed(c).map((r) => r.key);

describe("A conversation is a session on a machine", () => {
  test("scenario: live and closed are one row", () => {
    const r = run([mach({ name: "mac-studio", terminals: [term("t5", "abc")], sessions: [sess("abc")] })]);
    const rows = r.cards.flatMap(chats);
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ key: "claude:abc", running: true, terminal: "t5", machine: "mac-studio", title: "chat abc", messages: 5, organisable: true });
    expect(rows[0].session.resume_command).toEqual(["claude", "--resume", "abc"]);
  });

  test("scenario: live terminal without a session - a terminal-keyed row without organisation", () => {
    const doc = { v: 1, chats: { "terminal:t9": { pinned: 1 } } };
    const r = run([mach({ terminals: [term("t9", null, { title: "scratch agent", folder: "/w/app" })], doc })]);
    const rows = r.cards.flatMap(chats);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: "terminal:t9", sessionId: null, organisable: false, running: true, pinned: null, title: "scratch agent" });
    expect(r.cards.map((c) => c.kind)).toEqual(["repo"]); // not pinned, whatever the doc says
    // it leaves the list when it closes
    expect(run([mach({ terminals: [], doc })]).cards).toEqual([]);
  });

  test("a terminal that is no agent is not a conversation", () => {
    expect(run([mach({ terminals: [{ address: "t1", status: "idle", labels: {} }] })]).cards).toEqual([]);
  });

  test("a closed row is a session no terminal carries", () => {
    const r = run([mach({ terminals: [term("t1", "a")], sessions: [sess("a"), sess("b")] })], { more: ALL });
    const rows = chats(r.cards[0]);
    expect(rows.map((x) => [x.key, x.running])).toEqual([["claude:a", true], ["claude:b", false]]);
  });
});

describe("Closed conversations window", () => {
  const busy = () => Array.from({ length: 25 }, (_, i) => sess(`s${String(i).padStart(2, "0")}`, { timestamp: iso(1 + i * 0.4) }));
  const idOf = (sessions) => card(run([mach({ sessions, terminals: [live()] })]), "app").id;

  test("scenario: busy repo - closed chats are hidden, Show 25 more reveals them all", () => {
    const sessions = busy();
    const c = card(run([mach({ sessions, terminals: [live()] })]), "app");
    expect(closedKeys(c)).toEqual([]);
    expect(c.rows.at(-1)).toMatchObject({ kind: "more", hidden: 25, cardId: c.id });
    expect(c.counts).toMatchObject({ closed: 25, total: 26, running: 1 });
  });

  test("the first Show more reveals 10 (the newest), then it pages in", () => {
    const sessions = busy();
    const id = idOf(sessions);
    const first = card(run([mach({ sessions, terminals: [live()] })], { more: { [id]: PER_GROUP } }), "app");
    expect(closedKeys(first)).toEqual(sessions.slice(0, PER_GROUP).map((s) => `claude:${s.id}`));
    expect(first.rows.find((r) => r.kind === "more").hidden).toBe(15);
    const c = card(run([mach({ sessions, terminals: [live()] })], { more: { [id]: 2 * PER_GROUP } }), "app");
    expect(closed(c)).toHaveLength(20);
    expect(c.rows.find((r) => r.kind === "more").hidden).toBe(5);
    const all = card(run([mach({ sessions, terminals: [live()] })], { more: new Map([[id, 25]]) }), "app");
    expect(all.rows.some((r) => r.kind === "more")).toBe(false);
  });

  test("a user group hides its closed chats too, and its card stays when it has only closed ones", () => {
    const doc = { v: 1, groups: [{ id: "g-1", name: "Auth" }], chats: { "claude:a": { group: "g-1" }, "claude:b": { group: "g-1" } } };
    const sessions = [sess("a"), sess("b", { timestamp: iso(2) })];
    const r = run([mach({ doc, sessions })]);
    expect(r.cards.map((c) => [c.kind, c.title, keys(c)])).toEqual([["group", "Auth", []]]);
    expect(r.cards[0].rows).toMatchObject([{ kind: "more", hidden: 2 }]);
    expect(keys(run([mach({ doc, sessions })], { more: { [r.cards[0].id]: PER_GROUP } }).cards[0])).toEqual(["claude:a", "claude:b"]);
  });

  test("a repo with only closed chats has no card", () => {
    const r = run([mach({ sessions: [sess("a"), sess("b", { directory: "/w/other" })], terminals: [live("/w/other")] })]);
    expect(r.cards.map((c) => c.title)).toEqual(["other"]);
    expect(run([mach({ sessions: [sess("a")] })]).cards).toEqual([]);
    // its closed chats stay out even when a "Show more" state names the card
    const id = idOf([]);
    expect(run([mach({ sessions: [sess("a")] })], { more: { [id]: 99 } }).cards).toEqual([]);
  });

  test("a pinned closed chat still shows in Pinned; an archived one in Archived", () => {
    const doc = { v: 1, chats: { "claude:a": { pinned: 1 }, "claude:b": { archived: 5 } } };
    const r = run([mach({ doc, sessions: [sess("a"), sess("b")] })]);
    expect(r.cards.map((c) => [c.title, keys(c)])).toEqual([["Pinned", ["claude:a"]], ["Archived", ["claude:b"]]]);
  });

  test("running chats are never paged out", () => {
    const sessions = Array.from({ length: 12 }, (_, i) => sess(`s${i}`, { timestamp: iso(1 + i) }));
    const c = run([mach({ sessions, terminals: [term("t1", "s11")] })]).cards[0];
    expect(keys(c)).toEqual(["claude:s11"]);
    expect(c.rows.at(-1)).toMatchObject({ kind: "more", hidden: 11 });
  });

  test("14 days by default, wider on request; no agent or folder is filtered out", () => {
    const sessions = [sess("new"), sess("old", { timestamp: iso(20) })];
    const terminals = [live()];
    expect(closedKeys(run([mach({ sessions, terminals })], { more: ALL }).cards[0])).toEqual(["claude:new"]);
    expect(run([mach({ sessions, terminals })], { days: 28, more: ALL }).cards.flatMap(closed)).toHaveLength(2);
  });

  test("scenario: scratch folders appear in their own group like any other", () => {
    const r = run([mach({ sessions: [sess("t", { directory: "/tmp/scratch-1", agent: "codex" })], terminals: [live("/tmp/scratch-1")] })], { more: ALL });
    expect(r.cards[0]).toMatchObject({ kind: "repo", title: "scratch-1", sub: "/tmp/scratch-1" });
    expect(closed(r.cards[0])[0].key).toBe("codex:t");
  });
});

describe("Automatic repo groups", () => {
  test("repoGroup: the table", () => {
    const g = (f, repoOf) => repoGroup(f, repoOf);
    expect(g("/Users/me/workspace/work/.ez/drift/scale-issues")).toEqual({ key: "/Users/me/workspace/work/drift", name: "drift" });
    expect(g("/Users/me/workspace/work/drift/.claude/worktrees/x")).toEqual({ key: "/Users/me/workspace/work/drift", name: "drift" });
    expect(g("/Users/me/workspace/work/.ez/drift/a/sub/dir")).toEqual({ key: "/Users/me/workspace/work/drift", name: "drift" });
    expect(g("/tmp/x/")).toEqual({ key: "/tmp/x", name: "x" });
    expect(g("")).toEqual({ key: "", name: "No folder" });
    expect(g(null).name).toBe("No folder");
    // git's answer wins, normalised to the repo's folder
    expect(g("/w/drift/pkg", () => "/w/drift/.git")).toEqual({ key: "/w/drift", name: "drift" });
    expect(g("/w/.ez/drift/b", () => "/w/drift/.bare")).toEqual({ key: "/w/drift", name: "drift" });
    expect(g("/w/x.git", () => "/w/x.git")).toEqual({ key: "/w/x.git", name: "x" });
    expect(g("/w/y", () => null)).toEqual({ key: "/w/y", name: "y" });
    expect(g("/w/y", () => { throw new Error("git"); })).toEqual({ key: "/w/y", name: "y" });
  });

  test("scenario: worktree chat - in the drift group with the main checkout's conversations", () => {
    const repoOf = (f) => (f === "/Users/me/workspace/work/drift" ? "/Users/me/workspace/work/drift/.git" : null);
    const r = run([mach({ repoOf, terminals: [live("/Users/me/workspace/work/drift")], sessions: [
      sess("main", { directory: "/Users/me/workspace/work/drift" }),
      sess("ez", { directory: "/Users/me/workspace/work/.ez/drift/scale-issues", timestamp: iso(2) }),
      sess("cl", { directory: "/Users/me/workspace/work/drift/.claude/worktrees/x", timestamp: iso(3) }),
    ] })], { more: ALL });
    expect(r.cards).toHaveLength(1);
    expect(r.cards[0]).toMatchObject({ kind: "repo", title: "drift" });
    expect(closedKeys(r.cards[0])).toEqual(["claude:main", "claude:ez", "claude:cl"]);
  });

  test("scenario: not a repo - the group is that folder", () => {
    const r = run([mach({ sessions: [sess("a", { directory: "/home/me/notes" })], terminals: [live("/home/me/notes")] })]);
    expect(r.cards[0]).toMatchObject({ title: "notes", sub: "/home/me/notes" });
  });

  test("a chat the document puts in a user group is there; an unknown group means its automatic one", () => {
    const doc = { v: 1, groups: [{ id: "g-1", name: "Auth" }], chats: { "claude:a": { group: "g-1" }, "claude:b": { group: "g-gone" } } };
    const r = run([mach({ doc, sessions: [sess("a"), sess("b", { timestamp: iso(2) })], terminals: [live()] })], { more: ALL });
    expect(r.cards.map((c) => [c.title, c.kind, closedKeys(c)])).toEqual([["Auth", "group", ["claude:a"]], ["app", "repo", ["claude:b"]]]);
  });
});

describe("Nesting", () => {
  const forks = [{ child: "b", parent: "a", at: 1 }];
  test("scenario: fork - b is drawn under a", () => {
    const c = run([mach({ sessions: [sess("a", { timestamp: iso(2) }), sess("b")], lineage: forks, terminals: [live()] })], { more: ALL }).cards[0];
    expect(closed(c).map((r) => [r.key, r.depth, r.parent, r.forkOf])).toEqual([["claude:a", 0, null, null], ["claude:b", 1, "claude:a", "claude:a"]]);
    expect(closed(c)[0].children).toBe(1);
  });

  test("the claude.forked_from label nests a running fork too", () => {
    const c = run([mach({ sessions: [sess("a", { timestamp: iso(2) })], terminals: [term("t2", "b", { labels: { "claude.forked_from": "a" } })] })]).cards[0];
    expect(chats(c).map((r) => [r.key, r.depth])).toEqual([["claude:a", 0], ["claude:b", 1]]);
  });

  test("scenario: manual nest wins - c is a fork of b, the document says a", () => {
    const doc = { v: 1, chats: { "claude:c": { parent: "claude:a" } } };
    const c = run([mach({ doc, lineage: [{ child: "c", parent: "b", at: 1 }], terminals: [live()], sessions: [sess("a", { timestamp: iso(3) }), sess("b", { timestamp: iso(2) }), sess("c")] })], { more: ALL }).cards[0];
    expect(closed(c).map((r) => [r.key, r.depth, r.parent, r.forkOf])).toEqual([
      ["claude:b", 0, null, null], ["claude:a", 0, null, null], ["claude:c", 1, "claude:a", "claude:b"],
    ]);
  });

  test("`root` detaches a fork; a parent that is unknown or archived is ignored", () => {
    const sessions = [sess("a", { timestamp: iso(2) }), sess("b")];
    const terminals = [live()];
    const detached = run([mach({ sessions, terminals, lineage: forks, doc: { v: 1, chats: { "claude:b": { root: true } } } })], { more: ALL }).cards[0];
    expect(closed(detached).map((r) => r.depth)).toEqual([0, 0]);
    const unknown = run([mach({ sessions, terminals, doc: { v: 1, chats: { "claude:b": { parent: "claude:zz" } } } })], { more: ALL }).cards[0];
    expect(closed(unknown).map((r) => r.depth)).toEqual([0, 0]);
    const archivedParent = run([mach({ sessions, terminals, lineage: forks, doc: { v: 1, chats: { "claude:a": { archived: 5 } } } })], { more: ALL });
    expect(closed(card(archivedParent, "app")).map((r) => [r.key, r.depth])).toEqual([["claude:b", 0]]);
    expect(keys(card(archivedParent, "Archived"))).toEqual(["claude:a"]);
  });

  test("a child is always in its root's group", () => {
    const doc = { v: 1, groups: [{ id: "g-1", name: "Auth" }], chats: { "claude:a": { group: "g-1" }, "claude:b": { group: "g-gone" } } };
    const r = run([mach({ doc, sessions: [sess("a", { timestamp: iso(2) }), sess("b", { directory: "/elsewhere/x" })], lineage: forks })], { more: ALL });
    expect(r.cards.map((c) => [c.title, keys(c)])).toEqual([["Auth", ["claude:a", "claude:b"]]]);
  });

  test("nesting never forms a cycle (the smallest key becomes the top)", () => {
    const doc = { v: 1, chats: { "claude:a": { parent: "claude:b" }, "claude:b": { parent: "claude:c" }, "claude:c": { parent: "claude:a" } } };
    const terminals = [live()];
    const c = run([mach({ doc, terminals, sessions: [sess("a"), sess("b"), sess("c")] })], { more: ALL }).cards[0];
    expect(closed(c).map((r) => [r.key, r.depth])).toEqual([["claude:a", 0], ["claude:c", 1], ["claude:b", 2]]);
    const twoFork = run([mach({ terminals, sessions: [sess("a"), sess("b")], lineage: [{ child: "a", parent: "b" }, { child: "b", parent: "a" }] })], { more: ALL }).cards[0];
    expect(closed(twoFork).map((r) => r.depth).sort()).toEqual([0, 1]);
    expect(closed(run([mach({ terminals, sessions: [sess("a")], lineage: [{ child: "a", parent: "a" }] })], { more: ALL }).cards[0])).toHaveLength(1);
  });
});

describe("Order", () => {
  test("scenario: manual order - x above y, then the rest by recency", () => {
    const sessions = [sess("new", { timestamp: iso(1) }), sess("y", { timestamp: iso(2) }), sess("x", { timestamp: iso(5) })];
    const terminals = [live()];
    expect(closedKeys(run([mach({ sessions, terminals })], { more: ALL }).cards[0])).toEqual(["claude:new", "claude:y", "claude:x"]);
    const doc = d.withOrder(null, ["claude:x", "claude:y"]);
    expect(closedKeys(run([mach({ sessions, doc, terminals })], { more: ALL }).cards[0])).toEqual(["claude:x", "claude:y", "claude:new"]);
  });
  test("pinned chats go to Pinned in pin order; running ones need no section", () => {
    const doc = { v: 1, chats: { "claude:b": { pinned: 20 }, "claude:a": { pinned: 10 } } };
    const r = run([mach({ doc, sessions: [sess("a"), sess("b"), sess("c")], terminals: [term("t1", "c")] })]);
    expect(r.cards.map((c) => [c.title, keys(c)])).toEqual([["Pinned", ["claude:a", "claude:b"]], ["app", ["claude:c"]]]);
    expect(r.cards[0].counts.running).toBe(0);
  });
  test("a pinned child is lifted out of its parent, with its own children", () => {
    const lineage = [{ child: "b", parent: "a" }, { child: "c", parent: "b" }];
    const r = run([mach({ lineage, doc: { v: 1, chats: { "claude:b": { pinned: 1 } } }, sessions: [sess("a", { timestamp: iso(3) }), sess("b", { timestamp: iso(2) }), sess("c")], terminals: [live()] })], { more: ALL });
    expect(r.cards.map((c) => [c.title, closed(c).map((x) => [x.key, x.depth])])).toEqual([
      ["Pinned", [["claude:b", 0], ["claude:c", 1]]], ["app", [["claude:a", 0]]],
    ]);
  });
});

describe("Card order", () => {
  const sessions = [
    sess("p1", { directory: "/w/zeta", timestamp: iso(1) }), sess("p2", { directory: "/w/alpha", timestamp: iso(3) }),
    sess("p3", { directory: "/w/mid", timestamp: iso(2) }), sess("p4", { directory: "/w/ordered", timestamp: iso(9) }),
  ];
  test("Pinned, ordered groups, unordered repos by recent activity, Archived", () => {
    const doc = { v: 1, groups: [{ id: "g-1", name: "Mine" }, { id: "repo:/w/ordered", name: "ordered" }], chats: { "claude:p1": { pinned: 1 }, "claude:p2": { archived: 5 }, "claude:p4": { group: "repo:/w/ordered" } } };
    // a repo is drawn only with a running chat: p3-p6 run (their session times keep the recency order)
    const terminals = ["p3", "p4", "p5", "p6"].map((id) => term(`t-${id}`, id));
    const r = run([mach({ doc, terminals, sessions: [...sessions, sess("p5", { directory: "/w/x", timestamp: iso(4), }), sess("p6", { directory: "/w/y", timestamp: iso(1.5), })] })]);
    expect(r.cards.map((c) => [c.kind, c.title])).toEqual([
      ["pinned", "Pinned"], ["group", "Mine"], ["repo", "ordered"], ["repo", "y"], ["repo", "mid"], ["repo", "x"], ["archived", "Archived"],
    ]);
    expect(r.cards.at(-1)).toMatchObject({ folded: true, counts: { total: 1 } });
  });
  test("scenario: new repo - its card appears after the ordered groups", () => {
    const doc = { v: 1, groups: [{ id: "g-1", name: "Mine" }] };
    const r = run([mach({ doc, terminals: [live("/w/never-seen")], sessions: [sess("n", { directory: "/w/never-seen" })] })]);
    expect(r.cards.map((c) => c.title)).toEqual(["Mine", "never-seen"]);
    expect(r.cards[0].rows).toEqual([]);
  });
  test("a placed repo group with no chats shows nothing; a minimized one is folded until expanded", () => {
    const doc = { v: 1, groups: [{ id: "repo:/w/gone", name: "gone", minimized: true }, { id: "repo:/w/app", name: "app", minimized: true }] };
    const m = () => mach({ doc, terminals: [live()], sessions: [sess("a")] });
    const r = run([m()], { more: ALL });
    expect(r.cards.map((c) => [c.title, c.folded, c.minimized])).toEqual([["app", true, true]]);
    expect(closed(r.cards[0])).toHaveLength(1); // rows are there: the caller draws the header only
    expect(run([m()], { expanded: [r.cards[0].id] }).cards[0].folded).toBe(false);
  });
  test("cards are per machine, machines in input order", () => {
    const r = run([mach({ name: "b", sessions: [sess("a")], terminals: [live()] }), mach({ name: "a", sessions: [sess("a")], terminals: [live()] })]);
    expect(r.cards.map((c) => c.machine)).toEqual(["b", "a"]);
    expect(new Set(r.cards.map((c) => c.id)).size).toBe(2);
  });
});

describe("Index for running conversations", () => {
  test("scenario: jump - numbered 1..10 in list order, Pinned first, folded cards still count", () => {
    const doc = { v: 1, groups: [{ id: "repo:/w/b", name: "b", minimized: true }], chats: { "claude:z": { pinned: 1 } } };
    const r = run([mach({ doc, sessions: [
      sess("a", { directory: "/w/a" }), sess("b", { directory: "/w/b" }), sess("z", { directory: "/w/z" }), sess("closed", { directory: "/w/a", timestamp: iso(3) }),
    ], terminals: [term("t1", "a"), term("t2", "b"), term("t3", "z")] })], { more: ALL });
    expect(r.cards.map((c) => c.title)).toEqual(["Pinned", "b", "a"]);
    expect([...r.index].map(([n, row]) => [n, row.key])).toEqual([[1, "claude:z"], [2, "claude:b"], [3, "claude:a"]]);
    expect(r.cards[1].folded).toBe(true);
    expect(r.cards.flatMap(chats).find((x) => x.key === "claude:closed").number).toBeNull();
    expect(r.index.get(3).terminal).toBe("t1"); // ctrl+3 focuses the third running conversation's terminal
  });
  test("at most 10, across machines in order", () => {
    const many = (m) => mach({ name: m, sessions: Array.from({ length: 7 }, (_, i) => sess(`${m}${i}`, { timestamp: iso(1 + i / 10) })), terminals: Array.from({ length: 7 }, (_, i) => term(`${m}t${i}`, `${m}${i}`)) });
    const r = run([many("a"), many("b")]);
    expect(r.index.size).toBe(10);
    expect(r.index.get(8).machine).toBe("b");
    expect(r.cards.flatMap(chats).filter((x) => x.number !== null)).toHaveLength(10);
  });
});

describe("Archive visibility", () => {
  const doc = { v: 1, chats: { "claude:a": { archived: 5 } } };
  test("an archived conversation is listed only under Archived", () => {
    const r = run([mach({ doc, terminals: [live()], sessions: [sess("a"), sess("b")] })], { more: ALL });
    expect(r.cards.map((c) => [c.title, closedKeys(c)])).toEqual([["app", ["claude:b"]], ["Archived", ["claude:a"]]]);
    expect(r.cards[1].rows[0]).toMatchObject({ archived: 5, depth: 0 });
  });
  test("scenario: archived chat resumed elsewhere - it shows in its group as running", () => {
    const r = run([mach({ doc, sessions: [sess("a")], terminals: [term("t1", "a")] })]);
    expect(r.cards.map((c) => [c.title, keys(c)])).toEqual([["app", ["claude:a"]]]);
    expect(r.cards[0].rows[0]).toMatchObject({ running: true, archived: 5, number: 1 });
  });
  test("Archived is ordered by archive time, newest first", () => {
    const d2 = { v: 1, chats: { "claude:a": { archived: 5 }, "claude:b": { archived: 9 } } };
    expect(keys(run([mach({ doc: d2, sessions: [sess("a"), sess("b")] })]).cards[0])).toEqual(["claude:b", "claude:a"]);
  });
});

describe("Offline machines", () => {
  test("scenario: laptop asleep - the last list stays, greyed, with no numbers", () => {
    const r = run([mach({ name: "mb-air", online: false, sessions: [sess("a")], terminals: [term("t1", "a")] }), mach({ name: "mac", terminals: [term("t2", "b")], sessions: [sess("b")] })]);
    const [off, on] = r.cards;
    expect(off).toMatchObject({ machine: "mb-air", offline: true });
    expect(chats(off)[0]).toMatchObject({ offline: true, number: null });
    expect(chats(on)[0]).toMatchObject({ offline: false, number: 1 });
    expect(r.index.size).toBe(1);
    expect(r.machines).toEqual([{ name: "mb-air", online: false }, { name: "mac", online: true }]);
  });
});

describe("One model for both clients", () => {
  const input = () => [
    mach({
      name: "mac",
      doc: { v: 1, groups: [{ id: "g-1", name: "Auth" }, { id: "repo:/w/b", name: "b", minimized: true }], chats: {
        "claude:s1": { group: "g-1", order: 2 }, "claude:s2": { group: "g-1", order: 1 }, "claude:s3": { pinned: 4 }, "claude:s6": { archived: 3 }, "claude:s5": { parent: "claude:s1" },
      } },
      lineage: [{ child: "s7", parent: "s8" }, { child: "s8", parent: "s7" }],
      sessions: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => sess(`s${i}`, { directory: i % 2 ? "/w/a" : "/w/b", timestamp: iso(i / 3) })),
      terminals: [term("t3", "s3"), term("t1", "s1"), term("t9", null)],
    }),
    mach({ name: "box", online: false, sessions: [sess("x", { agent: "codex", directory: "/srv/y" }), sess("y", { directory: "/srv/y" })] }),
  ];
  const shuffle = (a, seed) => a.map((v, i) => [v, Math.sin(i * seed + seed)]).sort((p, q) => p[1] - q[1]).map((p) => p[0]);

  test("same input, same rows: and the order of the input lists does not matter", () => {
    const strip = (r) => JSON.stringify({ cards: r.cards, index: [...r.index].map(([n, row]) => [n, row.id]), machines: r.machines });
    const base = strip(run(input()));
    expect(strip(run(input()))).toBe(base);
    for (const seed of [1, 2, 3, 7]) {
      const ms = input().map((m) => ({ ...m, sessions: shuffle(m.sessions, seed), terminals: shuffle(m.terminals, seed + 1), lineage: shuffle(m.lineage, seed + 2) }));
      expect(strip(run(ms))).toBe(base);
    }
  });
  test("it is pure: the input is not changed", () => {
    const ms = input();
    const copy = JSON.stringify(ms);
    run(ms, { more: { x: 1 }, expanded: ["x"] });
    expect(JSON.stringify(ms)).toBe(copy);
  });
  test("empty and malformed input give no cards", () => {
    expect(run([]).cards).toEqual([]);
    expect(run([mach({ sessions: [null, {}, { id: "x" }], terminals: [null, {}], doc: "junk", lineage: [null] })]).cards).toEqual([]);
    expect(build({ now: NOW }).cards).toEqual([]);
  });
});

describe("titles and row fields", () => {
  test("the document's title wins over fr's and is exposed for Rename", () => {
    const r = run([mach({ doc: { v: 1, chats: { "claude:a": { title: "Mine" } } }, sessions: [sess("a")], terminals: [live()] })], { more: ALL });
    expect(closed(r.cards[0])[0]).toMatchObject({ title: "Mine", custom: "Mine" });
  });
  test("a running chat fr does not list yet counts as now and shows the terminal's folder and title", () => {
    const r = run([mach({ terminals: [term("t1", "n", { folder: "/w/fresh", title: "starting" })] })]);
    expect(chats(r.cards[0])[0]).toMatchObject({ at: NOW, folder: "/w/fresh", title: "starting", repo: { name: "fresh" } });
  });
  test("status is the most urgent of the chat's terminals", () => {
    const r = run([mach({ terminals: [term("t1", "n", { status: "idle" }), term("t2", "n", { status: "blocked" })] })]);
    expect(chats(r.cards[0])[0]).toMatchObject({ status: "blocked", terminals: ["t1", "t2"], terminal: "t1" });
    expect(r.cards[0].counts.status).toEqual([{ status: "blocked", count: 1 }]);
  });
});

describe("Show less and the card scope", () => {
  const many = (n, o = {}) => Array.from({ length: n }, (_, i) => sess(`c${i}`, { timestamp: iso(1 + i / 100), ...o }));
  const one = (sessions, o = {}) => card(run([mach({ sessions, terminals: [live()] })], o), "app");

  test("scenario: show less - revealed closed chats get a less row after the more row", () => {
    const sessions = many(25);
    const id = one(sessions).id;
    expect(one(sessions).rows.some((r) => r.kind === "less")).toBe(false);
    const c = one(sessions, { more: { [id]: PER_GROUP } });
    expect(c.rows.slice(-2)).toMatchObject([{ kind: "more", hidden: 15 }, { kind: "less", cardId: id, shown: 10, machine: "mac" }]);
    expect(c.rows.at(-1).id).toBe(`${id}\u0000less`);
    const all = one(sessions, { more: { [id]: 25 } });
    expect(all.rows.at(-1)).toMatchObject({ kind: "less", shown: 25 });
    expect(all.rows.some((r) => r.kind === "more")).toBe(false);
  });

  test("scenario: nothing revealed - no less row (more 0, or no closed chats)", () => {
    const id = one(many(3)).id;
    expect(one(many(3), { more: { [id]: 0 } }).rows.some((r) => r.kind === "less")).toBe(false);
    expect(one([], { more: { [id]: 10 } }).rows.some((r) => r.kind === "less")).toBe(false);
  });

  test("pinned and archived cards have no less row and no scope", () => {
    const doc = { v: 1, chats: { "claude:c0": { pinned: 1 }, "claude:c1": { archived: 2 } } };
    const r = run([mach({ doc, sessions: many(2) })]);
    expect(r.cards.length).toBe(2);
    for (const c of r.cards) { expect(c.scope).toBeNull(); expect(c.rows.some((x) => x.kind === "less")).toBe(false); }
  });

  test("a repo card's scope is its repo", () => {
    expect(one(many(2)).scope).toEqual({ repos: ["/w/app"], names: ["app"] });
  });

  test("a user group's scope is the distinct repos of all its chats, hidden ones included", () => {
    const base = { v: 1, groups: [{ id: "g-1", name: "Work" }], chats: { "claude:a": { group: "g-1" }, "claude:b": { group: "g-1" }, "claude:c": { group: "g-1" } } };
    const sessions = [sess("a", { directory: "/w/app" }), sess("b", { directory: "/w/api" }), sess("c", { directory: "/w/api", timestamp: iso(2) })];
    const g = card(run([mach({ doc: base, sessions, terminals: [term("t1", "a", { folder: "/w/app" })] })]), "Work");
    expect(g.rows.some((x) => x.kind === "more")).toBe(true); // b and c are hidden
    expect(g.scope).toEqual({ repos: ["/w/app", "/w/api"], names: ["app", "api"] });
  });

  test("worktrees count as their repo in a scope", () => {
    const base = { v: 1, groups: [{ id: "g-1", name: "Work" }], chats: { "claude:a": { group: "g-1" }, "claude:b": { group: "g-1" } } };
    const sessions = [sess("a", { directory: "/w/.ez/app/fix" }), sess("b", { directory: "/w/app" })];
    expect(card(run([mach({ doc: base, sessions })]), "Work").scope).toEqual({ repos: ["/w/app"], names: ["app"] });
  });
});

describe("stepChats and runningOrder", () => {
  const order = ["a", "b", "c"];
  test("steps with wrap", () => {
    expect(stepChats(order, "b", 1)).toBe("c");
    expect(stepChats(order, "c", 1)).toBe("a");
    expect(stepChats(order, "a", -1)).toBe("c");
    expect(stepChats(order, "b", -1)).toBe("a");
  });
  test("nothing focused: next is the first, previous the last", () => {
    expect(stepChats(order, null, 1)).toBe("a");
    expect(stepChats(order, null, -1)).toBe("c");
    expect(stepChats(order, "zz", 1)).toBe("a");
    expect(stepChats(order, "zz", -1)).toBe("c");
  });
  test("empty list and a custom comparison", () => {
    expect(stepChats([], "a", 1)).toBeNull();
    expect(stepChats([{ address: "1" }, { address: "2" }], "1", 1, (e, f) => e.address === f)).toEqual({ address: "2" });
  });
  test("runningOrder: running online chats in card order, beyond ten, skipping offline machines", () => {
    const terminals = Array.from({ length: 12 }, (_, i) => term(`t${i}`, `s${i}`, { folder: "/w/app" }));
    const sessions = terminals.map((t, i) => sess(`s${i}`));
    const r = run([mach({ terminals, sessions }), mach({ name: "off", online: false, terminals: [term("x", "z", { folder: "/w/z" })], sessions: [sess("z", { directory: "/w/z" })] })]);
    const o = runningOrder(r.cards);
    expect(o).toHaveLength(12);
    expect(o.every((x) => x.machine === "mac" && x.terminal)).toBe(true);
    expect(o.slice(0, 10).map((x) => x.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(o[10].number).toBeNull();
  });
});

describe("cardStrip: the focused card's running chats", () => {
  // /w/app is the main checkout; /w/.ez/app/feat and /w/app/.claude/worktrees/x are its worktrees.
  const repoOf = (f) => (f.startsWith("/w/app") || f.startsWith("/w/.ez/app") ? "/w/app/.git" : f.startsWith("/w/other") ? "/w/other/.git" : null);
  const strip = (machines, at, o) => cardStrip(run(machines, o).cards, at);
  const ids = (s) => s.chats.map((c) => c.key);

  test("a repo card spanning a worktree: same pills whichever chat is focused", () => {
    const m = mach({ repoOf, terminals: [term("t1", "a", { folder: "/w/app" }), term("t2", "b", { folder: "/w/app/src" }), term("t3", "c", { folder: "/w/.ez/app/feat" }), term("t4", "d", { folder: "/w/other" })],
      sessions: [sess("a", { directory: "/w/app" }), sess("b", { directory: "/w/app/src" }), sess("c", { directory: "/w/.ez/app/feat" }), sess("d", { directory: "/w/other" })] });
    const s2 = strip([m], "t2"), s3 = strip([m], "t3");
    expect(s3).toEqual(s2);
    expect(s2.card).toMatchObject({ title: "app", kind: "repo", machine: "mac" });
    expect(s2.card.id).toBe("mac\u0000repo:/w/app");
    expect(ids(s2).sort()).toEqual(["claude:a", "claude:b", "claude:c"]);
    expect(Object.fromEntries(s2.chats.map((c) => [c.key, c.worktree]))).toEqual({ "claude:a": false, "claude:b": false, "claude:c": true });
    expect(s2.chats.every((c) => c.terminal && c.id.startsWith("mac\u0000") && c.status === "idle")).toBe(true);
    expect(s2.chats.map((c) => c.index).sort()).toEqual([1, 2, 3]);
    expect(strip([m], "t4").chats.map((c) => c.key)).toEqual(["claude:d"]); // another card
  });

  test("a .claude/worktrees folder inside the repo counts as a worktree", () => {
    const m = mach({ repoOf, terminals: [term("t1", "a", { folder: "/w/app/.claude/worktrees/x" })], sessions: [sess("a", { directory: "/w/app/.claude/worktrees/x" })] });
    expect(strip([m], "t1").chats[0].worktree).toBe(true);
  });

  test("closed chats get no pill; the index is the ctrl+N number", () => {
    const m = mach({ terminals: [term("t1", "a"), term("t2", "b")], sessions: [sess("a"), sess("b"), sess("z", { timestamp: iso(2) })] });
    const r = run([m], { more: ALL });
    const s = cardStrip(r.cards, "t1");
    expect(s.chats.map((c) => c.key)).toEqual(["claude:a", "claude:b"]);
    expect(s.chats.map((c) => r.index.get(c.index).key)).toEqual(["claude:a", "claude:b"]);
  });

  test("index is null past ten running chats", () => {
    const n = Array.from({ length: 11 }, (_, i) => `c${String(i).padStart(2, "0")}`);
    const m = mach({ terminals: n.map((id, i) => term(`t${i}`, id)), sessions: n.map((id) => sess(id)) });
    const s = strip([m], "t0");
    expect(s.chats).toHaveLength(11);
    expect(s.chats.filter((c) => c.index === null)).toHaveLength(1);
  });

  test("Pinned: chats of several repos", () => {
    const doc = { v: 1, chats: { "claude:a": { pinned: 1 }, "claude:d": { pinned: 2 } } };
    const m = mach({ doc, repoOf, terminals: [term("t1", "a", { folder: "/w/app" }), term("t4", "d", { folder: "/w/other" }), term("t5", "e", { folder: "/w/app" })],
      sessions: [sess("a"), sess("d", { directory: "/w/other" }), sess("e")] });
    const s = strip([m], "t4");
    expect(s.card).toMatchObject({ title: "Pinned", kind: "pinned" });
    expect(ids(s)).toEqual(["claude:a", "claude:d"]);
    expect(s.chats.every((c) => c.worktree === false)).toBe(true);
    expect(strip([m], "t5").card.kind).toBe("repo");
  });

  test("a user group: chats of several repos", () => {
    const doc = { v: 1, groups: [{ id: "g-1", name: "Auth" }], chats: { "claude:a": { group: "g-1" }, "claude:d": { group: "g-1" } } };
    const m = mach({ doc, repoOf, terminals: [term("t1", "a", { folder: "/w/app" }), term("t4", "d", { folder: "/w/other" })], sessions: [sess("a"), sess("d", { directory: "/w/other" })] });
    const s = strip([m], "t1");
    expect(s.card).toMatchObject({ title: "Auth", kind: "group" });
    expect(new Set(ids(s))).toEqual(new Set(["claude:a", "claude:d"]));
  });

  test("a shell terminal, an unknown or empty terminal: null", () => {
    const m = mach({ terminals: [term("t1", "a"), { address: "sh1", status: "idle", labels: {} }], sessions: [sess("a")] });
    for (const at of ["sh1", "nope", "", null, undefined]) expect(strip([m], at)).toBeNull();
    expect(cardStrip([], "t1")).toBeNull();
    expect(cardStrip(undefined, "t1")).toBeNull();
  });

  test("an offline machine has no strip, and does not hide another machine's", () => {
    const off = mach({ name: "nas", online: false, terminals: [term("t1", "a")], sessions: [sess("a")] });
    expect(strip([off], "t1")).toBeNull();
    const on = mach({ name: "mac", terminals: [term("t2", "b")], sessions: [sess("b")] });
    expect(strip([off, on], "t2").card.machine).toBe("mac");
    expect(strip([off, on], "t2").chats.map((c) => c.key)).toEqual(["claude:b"]);
  });

  test("nested chats follow their parent in drawn order", () => {
    const doc = { v: 1, chats: { "claude:c": { parent: "claude:a" } } };
    const m = mach({ doc, lineage: [{ child: "b", parent: "a", at: 1 }], terminals: [term("t1", "a"), term("t2", "b"), term("t3", "c"), term("t4", "d")],
      sessions: [sess("a", { timestamp: iso(3) }), sess("b", { timestamp: iso(2) }), sess("c", { timestamp: iso(1) }), sess("d", { timestamp: iso(0.5) })] });
    const r = run([m]);
    const drawn = r.cards[0].rows.filter((x) => x.kind === "chat");
    expect(drawn.some((x) => x.depth > 0)).toBe(true);
    const s = cardStrip(r.cards, "t3");
    expect(s.chats.map((c) => c.key)).toEqual(drawn.map((x) => x.key));
    const a = drawn.findIndex((x) => x.key === "claude:a");
    expect(drawn[a + 1].depth).toBeGreaterThan(0); // a child sits right after its parent
  });

  test("a chat on two terminals is one pill and matches either terminal", () => {
    const m = mach({ terminals: [term("t1", "a"), term("t2", "a")], sessions: [sess("a")] });
    const s1 = strip([m], "t1"), s2 = strip([m], "t2");
    expect(s1.chats).toHaveLength(1);
    expect(s2).toEqual(s1);
    expect(s1.chats[0].terminal).toBe("t1");
  });

  test("a terminal-keyed agent (no session) gets a pill", () => {
    const m = mach({ terminals: [term("t9", null, { title: "scratch", folder: "/w/app" })] });
    expect(strip([m], "t9").chats).toMatchObject([{ key: "terminal:t9", title: "scratch", worktree: false }]);
  });

  test("the Archived card is skipped; closed archived chats have no pills", () => {
    const doc = { v: 1, chats: { "claude:z": { archived: 5 } } };
    const m = mach({ doc, terminals: [term("t1", "a")], sessions: [sess("a"), sess("z")] });
    const r = run([m]);
    expect(strip([m], "t1").card.kind).toBe("repo");
    expect(cardStrip(r.cards.filter((c) => c.kind === "archived"), "t1")).toBeNull();
  });
});
