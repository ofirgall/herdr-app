import { describe, expect, it } from "vitest";
import { DOCS } from "@herdr/agent-model/docs.js";
import { readPrDoc, readSpaceMeta } from "../../src/core/meta";

/** A fake `call` answering doc.get from a table of name -> {value, version}; records the calls. */
const fake = (docs: Record<string, { value: unknown; version: number }>) => {
  const calls: { method: string; params: any }[] = [];
  const call = async (method: string, params: any) => {
    calls.push({ method, params });
    return docs[params.name] ?? { value: null, version: 0 };
  };
  return { call: { call } as any, calls };
};

describe("space-meta and pull-request documents", () => {
  it("resolves @herdr/agent-model from the app (the names come from its docs module)", () => {
    expect(DOCS.spaceMeta).toEqual({ name: "herdr.space-meta", legacy: "ofir.space-meta" });
  });

  it("herdr.* wins, and the legacy document is not even asked for", async () => {
    const { call, calls } = fake({ "herdr.space-meta": { value: { v: 1, spaces: { a: {} } }, version: 2 }, "ofir.space-meta": { value: { old: true }, version: 9 } });
    expect(await readSpaceMeta(call)).toEqual({ v: 1, spaces: { a: {} } });
    expect(calls.map((c) => c.params.name)).toEqual(["herdr.space-meta"]);
  });

  it("falls back to ofir.* while herdr.* was never written", async () => {
    const { call } = fake({ "ofir.space-meta": { value: { v: 1, groups: [] }, version: 4 }, "ofir.pull-requests": { value: { v: 1, prs: [] }, version: 1 } });
    expect(await readSpaceMeta(call)).toEqual({ v: 1, groups: [] });
    expect(await readPrDoc(call)).toEqual({ v: 1, prs: [] });
  });

  it("a herdr.* document written once but empty stays empty (no fallback)", async () => {
    const { call } = fake({ "herdr.pull-requests": { value: null, version: 3 }, "ofir.pull-requests": { value: { v: 1 }, version: 1 } });
    expect(await readPrDoc(call)).toBeUndefined();
  });

  it("missing gives undefined", async () => {
    expect(await readSpaceMeta(fake({}).call)).toBeUndefined();
    expect(await readPrDoc(fake({}).call)).toBeUndefined();
  });

  it("garbage (not an object) gives undefined", async () => {
    for (const value of ["text", 7, ["a"], true]) {
      expect(await readSpaceMeta(fake({ "herdr.space-meta": { value, version: 1 } }).call)).toBeUndefined();
    }
    expect(await readPrDoc(fake({ "ofir.pull-requests": { value: "x", version: 1 } }).call)).toBeUndefined();
    expect(await readSpaceMeta({ call: async () => "nonsense" } as any)).toBeUndefined();
  });

  it("reads another machine's document with `on`, and only ever doc.get", async () => {
    const { call, calls } = fake({ "herdr.space-meta": { value: { v: 1 }, version: 1 } });
    await readSpaceMeta(call, "mb-air");
    expect(calls).toEqual([{ method: "doc.get", params: { name: "herdr.space-meta", on: "mb-air" } }]);
  });

  it("a failing core rejects (the caller keeps what it had)", async () => {
    await expect(readSpaceMeta({ call: async () => { throw new Error("lost"); } } as any)).rejects.toThrow("lost");
  });
});
