import { describe, expect, test } from "bun:test";
import { makeDoc } from "../hc-doc.js";
import * as c from "../conversations-doc.js";

const DAY = 86400000;
const A = "claude:a";
const B = "claude:b";
const C = "codex:c";

describe("document contents", () => {
  test("keys are <agent>:<id>; a doc is read tolerantly", () => {
    expect(c.chatKey("claude", "abc")).toBe("claude:abc");
    expect(c.parseChatKey("claude:abc:def")).toEqual({ agent: "claude", id: "abc:def" });
    expect(c.parseChatKey("terminal")).toBeNull();
    const m = c.chatsOf({ v: 1, chats: { [A]: { pinned: 5, title: " T ", order: "x", junk: 1 }, bad: {}, [B]: "no", "claude:self": { parent: "claude:self" } } });
    expect([...m.keys()]).toEqual([A, "claude:self"]);
    expect(m.get(A)).toEqual({ group: null, parent: null, root: false, pinned: 5, archived: null, title: "T", order: null });
    expect(m.get("claude:self").parent).toBeNull();
    expect(c.chatsOf(null).size).toBe(0);
  });

  test("scenario: empty entry removed", () => {
    const pinned = c.withPin({ v: 1 }, A, 10);
    expect(pinned.chats[A]).toEqual({ pinned: 10 });
    expect(c.withUnpin(pinned, A).chats).toEqual({});
    const titled = c.withTitle(c.withPin({ v: 1 }, A, 10), A, "Mine");
    expect(c.withUnpin(titled, A).chats[A]).toEqual({ title: "Mine" });
  });

  test("scenario: unknown group is read as ungrouped", () => {
    const v = c.withMoveToGroup({ v: 1 }, A, "g-gone");
    expect(c.chatsOf(v).get(A).group).toBe("g-gone");
    expect(c.chatGroupsOf(v)).toEqual([]);
    // build() treats a group that is not in `groups` as the automatic one (see conversations.test.js)
  });

  test("groups list is read as { id, name, minimized, auto }", () => {
    const v = { v: 1, groups: [{ id: "g-1", name: "A", minimized: true }, { id: "repo:/x/drift", name: "drift" }, { name: "no id" }] };
    expect(c.chatGroupsOf(v)).toEqual([
      { id: "g-1", name: "A", minimized: true, auto: false },
      { id: "repo:/x/drift", name: "drift", minimized: false, auto: true },
    ]);
  });
});

describe("writers", () => {
  test("pin keeps the first time, archive and unarchive", () => {
    let v = c.withPin(null, A, 1);
    expect(c.withPin(v, A, 99).chats[A].pinned).toBe(1);
    v = c.withArchived(v, A, 7);
    expect(v.chats[A]).toEqual({ pinned: 1, archived: 7 });
    expect(c.withUnarchived(v, A).chats[A]).toEqual({ pinned: 1 });
    expect(c.withUnarchived(c.withArchived(null, A, 1), A).chats).toEqual({});
  });

  test("title: empty clears", () => {
    expect(c.withTitle(null, A, "  New  ").chats[A].title).toBe("New");
    expect(c.withTitle(c.withTitle(null, A, "x"), A, " ").chats).toEqual({});
  });

  test("parent / root / null", () => {
    let v = c.withParent(null, A, B);
    expect(v.chats[A]).toEqual({ parent: B });
    v = c.withParent(v, A, false);
    expect(v.chats[A]).toEqual({ root: true });
    v = c.withParent(v, A, C);
    expect(v.chats[A]).toEqual({ parent: C });
    expect(c.withParent(v, A, null).chats).toEqual({});
    expect(c.withParent(null, A, A).chats ?? {}).toEqual({});
    expect(c.withRoot(c.withParent(null, A, B), A, true).chats[A]).toEqual({ root: true });
    expect(c.withRoot(c.withRoot(null, A, true), A, false).chats).toEqual({});
  });

  test("move to group: order cleared, detach makes a root, auto target is added to the list", () => {
    let v = c.withOrder(null, [A, B]);
    expect(v.chats).toEqual({ [A]: { order: 1 }, [B]: { order: 2 } });
    v = c.withMoveToGroup(c.withParent(v, A, B), A, "g-1", { detach: true });
    expect(v.chats[A]).toEqual({ group: "g-1", root: true });
    v = c.withMoveToGroup(v, B, "repo:/w/drift", { name: "drift" });
    expect(v.chats[B]).toEqual({ group: "repo:/w/drift" });
    expect(v.groups).toEqual([{ id: "repo:/w/drift", name: "drift" }]);
    expect(c.withMoveToGroup(v, B, null).chats[B]).toBeUndefined();
  });

  test("order renumbers the listed chats only", () => {
    const v = c.withOrder({ v: 1, chats: { [C]: { order: 9 } } }, [B, A]);
    expect(v.chats).toEqual({ [C]: { order: 9 }, [B]: { order: 1 }, [A]: { order: 2 } });
  });

  test("group writers: new, rename, minimize, order, delete", () => {
    let v = c.withNewChatGroup(null, { id: "g-1", name: " Auth " });
    v = c.withNewChatGroup(v, { id: "g-2", name: "Infra" });
    expect(v.groups).toEqual([{ id: "g-1", name: "Auth" }, { id: "g-2", name: "Infra" }]);
    expect(c.withNewChatGroup(v, { id: "g-3", name: " " })).toBe(v);
    v = c.withRenamedChatGroup(v, "g-1", "Auth work");
    v = c.withChatGroupMinimized(v, "g-2", true);
    expect(v.groups[1]).toEqual({ id: "g-2", name: "Infra", minimized: true });
    expect(c.withChatGroupMinimized(v, "g-2", false).groups[1]).toEqual({ id: "g-2", name: "Infra" });
    v = c.withChatGroupMinimized(v, "repo:/w/drift", true, { name: "drift" });
    expect(v.groups[2]).toEqual({ id: "repo:/w/drift", name: "drift", minimized: true });
    expect(c.withChatGroupMinimized(c.withNewChatGroup(null, { id: "g-1", name: "x" }), "repo:/never", false).groups.length).toBe(1);
    v = c.withChatGroupOrder(v, ["repo:/w/drift", "g-2"]);
    expect(v.groups.map((g) => g.id)).toEqual(["repo:/w/drift", "g-2", "g-1"]);
    v = c.withMoveToGroup(v, A, "g-1");
    v = c.withoutChatGroup(v, "g-1");
    expect(v.groups.map((g) => g.id)).toEqual(["repo:/w/drift", "g-2"]);
    expect(v.chats).toEqual({});
  });

  test("unknown fields are kept at every level", () => {
    const v = { v: 1, future: { x: 1 }, chats: { [A]: { pinned: 1, later: "y" } }, groups: [{ id: "g-1", name: "A", icon: "z" }] };
    const w = c.withUnpin(c.withChatGroupMinimized(c.withTitle(v, A, "T"), "g-1", true), A);
    expect(w.future).toEqual({ x: 1 });
    expect(w.chats[A]).toEqual({ later: "y", title: "T" });
    expect(w.groups[0]).toEqual({ id: "g-1", name: "A", icon: "z", minimized: true });
    expect(v.chats[A]).toEqual({ pinned: 1, later: "y" }); // input untouched
  });
});

describe("renaming an automatic group makes it yours", () => {
  test("scenario: rename drift", () => {
    const auto = "repo:/w/drift";
    const v = c.withRenamedAutoGroup({ v: 1, groups: [{ id: "g-0", name: "Z" }, { id: auto, name: "drift", minimized: true }] }, auto, "g-9", "Auth work", [A, B]);
    expect(v.groups).toEqual([{ id: "g-0", name: "Z" }, { id: "g-9", name: "Auth work" }]);
    expect(v.chats).toEqual({ [A]: { group: "g-9" }, [B]: { group: "g-9" } });
    // the auto id is gone from the document, so a new drift chat is in a fresh automatic group
    expect(c.chatGroupsOf(v).some((g) => g.id === auto)).toBe(false);
  });
  test("an automatic group the doc does not hold goes at the end; empty names and known ids are refused", () => {
    const v = c.withRenamedAutoGroup({ v: 1, groups: [{ id: "g-0", name: "Z" }] }, "repo:/a", "g-1", "N", [A]);
    expect(v.groups.map((g) => g.id)).toEqual(["g-0", "g-1"]);
    expect(c.withRenamedAutoGroup(v, "repo:/a", "g-2", " ", [A])).toBe(v);
    expect(c.withRenamedAutoGroup(v, "repo:/a", "g-1", "N", [A])).toBe(v);
  });
});

describe("pins move to the document", () => {
  const term = (agent, id, pinned) => ({ labels: pinned ? { "herdr.pinned": "1" } : {}, session: id ? { agent, id } : undefined });
  test("scenario: existing pin", () => {
    const pins = c.pinsFromTerminals([term("claude", "a", true), term("claude", "b", false), term("claude", null, true), term("codex", "c", true)], 500);
    expect(pins).toEqual({ [A]: 500, [C]: 500 });
    const v = c.withPinsMigrated(null, pins, 500);
    expect(v.chats).toEqual({ [A]: { pinned: 500 }, [C]: { pinned: 500 } });
    expect(c.pinsMigratedAt(v)).toBe(500);
  });
  test("runs once, keeps existing pin times, keeps other migration marks", () => {
    const v = c.withPinsMigrated({ v: 1, migrated: { other: 1 }, chats: { [A]: { pinned: 3 } } }, { [A]: 500, [B]: 500 }, 500);
    expect(v.chats[A].pinned).toBe(3);
    expect(v.chats[B].pinned).toBe(500);
    expect(v.migrated).toEqual({ other: 1, pins: 500 });
    expect(c.withPinsMigrated(v, { [C]: 900 }, 900)).toBe(v);
  });
});

// A fake core behind makeDoc: JSON-RPC doc.get / doc.set with versions (compare-and-set).
function core(initial) {
  const s = { value: initial, version: 1, sets: 0, hook: null };
  const exec = async (_cmd, args) => {
    const req = JSON.parse(args[3]);
    const { name, value, version } = req.params;
    const ok = (result) => ({ code: 0, stdout: JSON.stringify({ jsonrpc: "2.0", id: req.id, result }) + "\n", stderr: "" });
    if (req.method === "doc.get") return ok({ value: JSON.parse(JSON.stringify(s.value)), version: s.version });
    s.sets++;
    if (s.hook) { const h = s.hook; s.hook = null; h(); }
    if (version !== s.version) {
      return { code: 0, stdout: JSON.stringify({ jsonrpc: "2.0", id: req.id, error: { code: -32000, message: "conflict", data: { kind: "conflict" } } }) + "\n", stderr: "" };
    }
    s.value = value;
    s.version++;
    return ok({ version: s.version });
  };
  return { s, doc: makeDoc({ exec }) };
}

describe("safe concurrent writes", () => {
  test("scenario: desktop and phone at once - both changes are in the document", async () => {
    const { s, doc } = core({ v: 1, groups: [{ id: "g-1", name: "Old" }], chats: {} });
    // the phone pins between the desktop's read and write: the first write conflicts and is re-applied
    s.hook = () => { s.value = c.withPin(s.value, A, 5); s.version++; };
    await doc.update("herdr.conversations", c.updater((v) => c.withRenamedChatGroup(v, "g-1", "New"), 1000));
    expect(s.value.groups[0].name).toBe("New");
    expect(s.value.chats[A]).toEqual({ pinned: 5 });
    expect(s.sets).toBe(2);
  });
  test("gives up after 3 conflicts", async () => {
    const { s, doc } = core({ v: 1 });
    const bump = () => { s.version++; s.hook = bump; };
    s.hook = bump;
    expect(await doc.update("herdr.conversations", c.updater((v) => c.withPin(v, A, 1), 1)).catch((e) => e.kind)).toBe("conflict");
    expect(s.sets).toBe(3);
  });
  test("scenario: newer schema - shown, but writers refuse", async () => {
    const v = { v: 2, chats: { [A]: { pinned: 1 } } };
    expect(c.writable(v)).toBe(false);
    expect(c.chatsOf(v).get(A).pinned).toBe(1);
    for (const w of [
      c.withPin(v, B, 1), c.withUnpin(v, A), c.withArchived(v, B, 1), c.withUnarchived(v, A), c.withTitle(v, A, "x"), c.withParent(v, A, B),
      c.withRoot(v, A, true), c.withMoveToGroup(v, A, "g-1"), c.withOrder(v, [A, B]), c.withNewChatGroup(v, { id: "g-1", name: "x" }),
      c.withRenamedChatGroup(v, "g-1", "x"), c.withoutChatGroup(v, "g-1"), c.withChatGroupMinimized(v, "g-1", true), c.withChatGroupOrder(v, ["g-1"]),
      c.withRenamedAutoGroup(v, "repo:/a", "g-1", "x", [A]), c.withPinsMigrated(v, { [B]: 1 }, 1),
    ]) expect(w).toBe(v);
    // through doc.update nothing is written
    const { s, doc } = core(v);
    await doc.update("herdr.conversations", c.updater((x) => c.withPin(x, B, 1), 1));
    expect(s.sets).toBe(0);
    expect(s.value).toEqual({ v: 2, chats: { [A]: { pinned: 1 } } });
  });
  test("missing or v: 1 documents are writable", () => {
    expect(c.writable(null)).toBe(true);
    expect(c.writable({ v: 1 })).toBe(true);
  });
});

describe("bounded size", () => {
  const now = 1000 * DAY;
  test("scenario: old archive is gone after the next write", () => {
    const v = { v: 1, chats: { [A]: { archived: now - 100 * DAY }, [B]: { archived: now - 10 * DAY } } };
    const w = c.updater((x) => c.withPin(x, C, now), now)(v);
    expect(Object.keys(w.chats).sort()).toEqual([B, C]);
  });
  test("never drops entries with other fields, even when old or over the limit", () => {
    const chats = {};
    for (const f of [{ group: "g-1" }, { parent: B }, { root: true }, { pinned: 4 }, { title: "x" }, { order: 2 }]) chats[`claude:${Object.keys(f)[0]}`] = { archived: 1, ...f };
    const w = c.fit({ v: 1, chats }, { now, max: 10 });
    expect(Object.keys(w.chats).length).toBe(6);
  });
  test("over the size limit: oldest archive-only entries go first", () => {
    const chats = {};
    for (let i = 0; i < 50; i++) chats[`claude:${String(i).padStart(3, "0")}`] = { archived: now - i * 1000 };
    chats["claude:keep"] = { pinned: 1 };
    const full = JSON.stringify({ v: 1, chats }).length;
    const w = c.fit({ v: 1, chats }, { now, max: Math.floor(full / 2) });
    expect(w.chats["claude:keep"]).toEqual({ pinned: 1 });
    const left = Object.keys(w.chats).filter((k) => k !== "claude:keep");
    expect(left.length).toBeLessThan(50);
    expect(left.length).toBeGreaterThan(0);
    expect(left).toContain("claude:000");
    expect(left).not.toContain("claude:049");
    expect(JSON.stringify(w).length).toBeLessThanOrEqual(Math.floor(full / 2));
  });
  test("nothing to prune returns the same value", () => {
    const v = { v: 1, chats: { [A]: { archived: now } } };
    expect(c.fit(v, { now })).toBe(v);
  });
});
