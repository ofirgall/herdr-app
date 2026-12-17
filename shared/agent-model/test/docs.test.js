import { describe, expect, test } from "bun:test";
import { DOCS, canWrite, migrate, pick } from "../docs.js";

// A fake hc-doc: named docs with versions; `set` is compare-and-set.
function fakeDoc(initial = {}, { beforeSet } = {}) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [k, { value: v, version: 1 }]));
  const sets = [];
  return {
    store,
    sets,
    async get(name) {
      return store.get(name) ? { ...store.get(name) } : { value: null, version: 0 };
    },
    async set(name, value, version) {
      sets.push({ name, value, version });
      if (beforeSet) beforeSet(store, name);
      const cur = store.get(name);
      if ((cur ? cur.version : 0) !== version) {
        const e = new Error("conflict");
        e.kind = "conflict";
        throw e;
      }
      store.set(name, { value, version: version + 1 });
      return { version: version + 1 };
    },
  };
}

describe("DOCS", () => {
  test("names and legacy names", () => {
    expect(DOCS.spaceMeta).toEqual({ name: "herdr.space-meta", legacy: "ofir.space-meta" });
    expect(DOCS.pullRequests).toEqual({ name: "herdr.pull-requests", legacy: "ofir.pull-requests" });
  });
});

describe("documents without a legacy name", () => {
  test("conversations has no legacy name", () => {
    expect(DOCS.conversations).toEqual({ name: "herdr.conversations", legacy: null });
  });
  test("pick reads the herdr doc or nothing, with a null legacy", () => {
    expect(pick({ value: { v: 1 }, version: 2 }, null)).toEqual({ value: { v: 1 }, source: "herdr" });
    expect(pick({ value: null, version: 0 }, null)).toEqual({ value: null, source: "none" });
  });
  test("migrate never reads a null name", async () => {
    const doc = fakeDoc();
    const gets = [];
    const spy = { ...doc, get: async (n) => { gets.push(n); return doc.get(n); } };
    expect(await migrate(spy, "conversations")).toBe("nothing");
    expect(gets).toEqual(["herdr.conversations"]);
    expect(gets).not.toContain(null);
    expect(doc.sets).toEqual([]);
  });
  test("migrate of an existing conversations doc says exists", async () => {
    expect(await migrate(fakeDoc({ "herdr.conversations": { v: 1 } }), "conversations")).toBe("exists");
  });
});

describe("pick", () => {
  const none = { value: null, version: 0 };
  test("herdr written -> herdr, even when legacy has data", () => {
    expect(pick({ value: { v: 1 }, version: 3 }, { value: { v: 1, old: true }, version: 9 })).toEqual({ value: { v: 1 }, source: "herdr" });
  });
  test("herdr written then emptied is still herdr", () => {
    expect(pick({ value: null, version: 4 }, { value: { old: 1 }, version: 2 })).toEqual({ value: null, source: "herdr" });
  });
  test("never written + legacy -> legacy", () => {
    expect(pick(none, { value: { old: 1 }, version: 2 })).toEqual({ value: { old: 1 }, source: "legacy" });
  });
  test("neither -> none", () => {
    expect(pick(none, none)).toEqual({ value: null, source: "none" });
    expect(pick(undefined, undefined)).toEqual({ value: null, source: "none" });
  });
});

describe("canWrite", () => {
  test("same or lower v, or no value, may be written", () => {
    expect(canWrite({ v: 1 }, 1)).toBe(true);
    expect(canWrite({ v: 0 }, 1)).toBe(true);
    expect(canWrite(null, 1)).toBe(true);
    expect(canWrite({}, 1)).toBe(true);
  });
  test("a v: 2 doc refuses writes from a v1 client", () => {
    expect(canWrite({ v: 2, spaces: {} }, 1)).toBe(false);
  });
});

describe("migrate", () => {
  test("copies the legacy value once, create-only", async () => {
    const doc = fakeDoc({ "ofir.space-meta": { v: 1, groups: [{ id: "g" }] } });
    expect(await migrate(doc, "spaceMeta")).toBe("copied");
    expect(doc.sets).toEqual([{ name: "herdr.space-meta", value: { v: 1, groups: [{ id: "g" }] }, version: 0 }]);
    expect(doc.store.get("ofir.space-meta").version).toBe(1); // legacy untouched
    expect(await migrate(doc, "spaceMeta")).toBe("exists");
    expect(doc.sets.length).toBe(1);
  });
  test("nothing to copy", async () => {
    const doc = fakeDoc();
    expect(await migrate(doc, "spaceMeta")).toBe("nothing");
    expect(doc.sets).toEqual([]);
  });
  test("a concurrent create yields exists and is not overwritten", async () => {
    const doc = fakeDoc({ "ofir.space-meta": { v: 1, a: 1 } }, {
      beforeSet: (store, name) => store.set(name, { value: { v: 1, other: 1 }, version: 1 }),
    });
    expect(await migrate(doc, "spaceMeta")).toBe("exists");
    expect(doc.store.get("herdr.space-meta").value).toEqual({ v: 1, other: 1 });
  });
  test("other errors propagate", async () => {
    const doc = fakeDoc({ "ofir.space-meta": { v: 1 } });
    doc.set = async () => {
      const e = new Error("down");
      e.kind = "unavailable";
      throw e;
    };
    await expect(migrate(doc, "spaceMeta")).rejects.toThrow("down");
  });
});
