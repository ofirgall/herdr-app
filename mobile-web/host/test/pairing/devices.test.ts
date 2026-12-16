import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DeviceStore } from "../../src/pairing/devices.ts";
import { State } from "../../src/state.ts";
import { tmpHome } from "../helpers.ts";
import { newKey } from "./helpers.ts";

function store(now = { t: Date.parse("2026-01-01T00:00:00Z") }) {
  const state = new State({ dir: tmpHome() });
  state.ensure();
  return { s: new DeviceStore(state, () => now.t), state, now };
}
const init = (name: string) => ({ name, publicKeyLine: newKey(), fingerprint: "SHA256:x" });

describe("devices", () => {
  it("stores only the hash of a 32-byte token, in a 600 file", () => {
    const { s, state } = store();
    const { device, token } = s.create(init("iphone"));
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    const path = state.path("devices.json");
    const text = readFileSync(path, "utf8");
    expect(text).not.toContain(token);
    expect(JSON.parse(text).devices[0].tokenHash).toBe(createHash("sha256").update(token).digest("base64url"));
    expect(device).toMatchObject({ name: "iphone", lastSeenAt: null });
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("gives a used name a number", () => {
    const { s } = store();
    expect(s.create(init("iphone")).device.name).toBe("iphone");
    expect(s.create(init("iPhone")).device.name).toBe("iPhone-2");
    expect(s.create(init("iphone")).device.name).toBe("iphone-3");
    expect(s.create(init("  ")).device.name).toBe("phone");
  });

  it("authenticates by token, not by anything else, and never returns the hash", () => {
    const { s } = store();
    const a = s.create(init("a"));
    const b = s.create(init("b"));
    expect(s.authenticate(a.token)).toMatchObject({ id: a.device.id, name: "a" });
    expect(s.authenticate(a.token)).not.toHaveProperty("tokenHash");
    expect(s.authenticate(b.token)?.name).toBe("b");
    expect(s.authenticate("nope")).toBeNull();
    expect(s.authenticate("")).toBeNull();
    expect(s.authenticate(createHash("sha256").update(a.token).digest("base64url"))).toBeNull(); // the hash is not a token
  });

  it("updates lastSeenAt, written at most once a minute", () => {
    const { s, state, now } = store();
    const { token } = s.create(init("a"));
    s.authenticate(token);
    const first = s.all()[0]!.lastSeenAt;
    expect(first).toBe("2026-01-01T00:00:00.000Z");
    now.t += 30_000;
    s.authenticate(token);
    expect(s.all()[0]!.lastSeenAt).toBe(first);
    now.t += 31_000;
    s.authenticate(token);
    expect(s.all()[0]!.lastSeenAt).toBe("2026-01-01T00:01:01.000Z");
    expect(state.path("devices.json")).toBeTruthy();
  });

  it("a revoked device no longer authenticates, and its record can be found until removed", () => {
    const { s } = store();
    const { device, token } = s.create(init("a"));
    s.revoke(device.id);
    expect(s.authenticate(token)).toBeNull();
    expect(s.find("A")).toMatchObject({ revoked: true, tokenHash: "" });
    expect(s.active()).toHaveLength(0);
    s.remove(device.id);
    expect(s.all()).toHaveLength(0);
  });

  it("refuses a corrupt file instead of resetting it", () => {
    const { s, state } = store();
    s.create(init("a"));
    writeFileSync(state.path("devices.json"), "{not json");
    expect(() => s.all()).toThrow(/not valid JSON/);
  });
});
