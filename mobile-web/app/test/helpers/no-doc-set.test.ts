import { describe, expect, it } from "vitest";
import { FakePeer, FakeTransport, goodHello } from "../core/helpers";
import { Core } from "../../src/core/core";
import { makeServices, tick, until } from "../ui/setup";
import { DocSetError, guardNoDocSet, takeDocWrites } from "./no-doc-set";

describe("the no-doc-set guard", () => {
  it("throws on doc.set and doc.update through the wrapped fake core, and records them", async () => {
    const transport = new FakeTransport();
    const peer = guardNoDocSet(new FakePeer(transport, goodHello()));
    const core = await Core.connect(transport);
    await expect(core.call("doc.set", { name: "herdr.space-meta", value: {}, version: 0 })).rejects.toThrow(/must never call doc.set/);
    await expect(core.call("doc.update", { name: "herdr-app" })).rejects.toThrow(/doc.update/);
    await expect(core.call("doc.get", { name: "herdr-app" })).resolves.toMatchObject({ version: 0 }); // reads are fine
    await tick();
    const writes = takeDocWrites();
    expect(writes.map((e) => e.method)).toEqual(["doc.set", "doc.update"]);
    expect(writes[0]).toBeInstanceOf(DocSetError);
    expect(takeDocWrites()).toEqual([]);
    expect(peer.methods()).toContain("doc.set");
  });

  it("is on for the fake cores of the UI test services (test/ui/setup.ts)", async () => {
    const { services, peers } = makeServices({ m1: {} });
    const session = services.machines.get("m1")!;
    await until(() => session.state.status.kind === "connected", "connected");
    await expect(session.call("doc.set", { name: "herdr-app", value: {}, version: 1 })).rejects.toThrow(/must never call doc.set/);
    expect(takeDocWrites()).toHaveLength(1);
    expect(peers.get("m1")!.methods()).toContain("doc.set");
    services.machines.dispose();
  });
});
