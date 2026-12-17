import { describe, expect, it } from "vitest";
import { withArchived, withMoveToGroup, withNewChatGroup, withPin, withTitle } from "@herdr/agent-model/conversations-doc.js";
import { ConflictError, NewerSchemaError, updateDoc, writeConversations } from "../../src/core/doc-write";
import { RpcError } from "../../src/core";

/** A fake core holding one document with a version; `after` runs after each doc.get (to simulate another writer landing first). */
function fakeCore(initial: unknown, opts: { after?: (n: number, store: { value: any; version: number }) => void } = {}) {
  const store = { value: initial as any, version: initial === null ? 0 : 1 };
  const calls: { method: string; params: any }[] = [];
  let gets = 0;
  const core = {
    async call(method: string, params: any) {
      calls.push({ method, params });
      if (method === "doc.get") { const r = { value: store.value, version: store.version }; opts.after?.(++gets, store); return r; }
      if (method === "doc.set") {
        if (params.version !== store.version) throw new RpcError(method, { message: "version mismatch", data: { kind: "conflict" } });
        store.value = params.value;
        store.version++;
        return { version: store.version };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  return { core: core as any, store, calls };
}

describe("writeConversations", () => {
  it("creates the document on a machine that never had one (version 0) and names the machine", async () => {
    const { core, store, calls } = fakeCore(null);
    await writeConversations(core, "mb-air", (v) => withPin(v, "claude:a", 5), 100);
    expect(store.value).toEqual({ v: 1, chats: { "claude:a": { pinned: 5 } } });
    expect(calls).toEqual([
      { method: "doc.get", params: { name: "herdr.conversations", on: "mb-air" } },
      { method: "doc.set", params: { name: "herdr.conversations", on: "mb-air", value: store.value, version: 0 } },
    ]);
  });

  it("uses on: null for this computer", async () => {
    const { core, calls } = fakeCore({ v: 1 });
    await writeConversations(core, null, (v) => withTitle(v, "claude:a", "x"), 1);
    expect(calls.every((c) => c.params.on === null)).toBe(true);
  });

  it("on a conflict reads again and re-applies the change to the new value (desktop renames a group while the phone pins)", async () => {
    // The desktop's write lands between our first read and our write.
    const { core, store, calls } = fakeCore({ v: 1, groups: [{ id: "g-1", name: "Work" }] }, {
      after: (n, s) => { if (n === 1) { s.value = { v: 1, groups: [{ id: "g-1", name: "Auth work" }] }; s.version++; } },
    });
    const out = await writeConversations(core, null, (v) => withPin(v, "claude:a", 7), 1);
    expect(out.groups).toEqual([{ id: "g-1", name: "Auth work" }]);
    expect(out.chats).toEqual({ "claude:a": { pinned: 7 } });
    expect(store.value).toEqual(out);
    expect(calls.filter((c) => c.method === "doc.get")).toHaveLength(2);
    expect(calls.filter((c) => c.method === "doc.set").map((c) => c.params.version)).toEqual([1, 2]);
  });

  it("gives up after 3 conflicting tries", async () => {
    const { core, calls } = fakeCore({ v: 1 }, { after: (_n, s) => { s.version++; } });
    await expect(writeConversations(core, null, (v) => withPin(v, "claude:a", 1), 1)).rejects.toBeInstanceOf(ConflictError);
    expect(calls.filter((c) => c.method === "doc.set")).toHaveLength(3);
  });

  it("refuses a document with a higher v: nothing is written", async () => {
    const newer = { v: 2, chats: { "claude:a": { title: "kept" } }, extra: true };
    const { core, store, calls } = fakeCore(newer);
    await expect(writeConversations(core, null, (v) => withPin(v, "claude:a", 1), 1)).rejects.toBeInstanceOf(NewerSchemaError);
    expect(calls.map((c) => c.method)).toEqual(["doc.get"]);
    expect(store.value).toBe(newer);
  });

  it("keeps fields it does not know", async () => {
    const { core, store } = fakeCore({ v: 1, future: { a: 1 }, chats: { "claude:a": { title: "t", newField: 3 } } });
    await writeConversations(core, null, (v) => withPin(v, "claude:a", 9), 1);
    expect(store.value.future).toEqual({ a: 1 });
    expect(store.value.chats["claude:a"]).toEqual({ title: "t", newField: 3, pinned: 9 });
  });

  it("does not write when the writer changes nothing", async () => {
    const { core, calls } = fakeCore({ v: 1, chats: {} });
    const out = await writeConversations(core, null, (v) => withNewChatGroup(v, { id: "g-x", name: "  " }), 1);
    expect(out).toEqual({ v: 1, chats: {} });
    expect(calls.map((c) => c.method)).toEqual(["doc.get"]);
  });

  it("prunes archive-only entries older than 90 days on every write", async () => {
    const now = 200 * 86400000;
    const { core, store } = fakeCore({ v: 1, chats: { "claude:old": { archived: 1 }, "claude:keep": { archived: now - 1000 } } });
    await writeConversations(core, null, (v) => withArchived(v, "claude:new", now), now);
    expect(Object.keys(store.value.chats).sort()).toEqual(["claude:keep", "claude:new"]);
  });

  it("moves a chat into a new group with the shared writers", async () => {
    const { core, store } = fakeCore(null);
    await writeConversations(core, null, (v) => withNewChatGroup(v, { id: "g-1", name: "Auth" }), 1);
    await writeConversations(core, null, (v) => withMoveToGroup(v, "claude:a", "g-1"), 1);
    expect(store.value.groups).toEqual([{ id: "g-1", name: "Auth" }]);
    expect(store.value.chats["claude:a"].group).toBe("g-1");
  });

  it("other errors surface unchanged", async () => {
    const core = { call: async () => { throw new RpcError("doc.get", { message: "gone" }, undefined, true); } } as any;
    await expect(updateDoc(core, "x", (v) => v)).rejects.toThrow(/gone/);
  });
});
