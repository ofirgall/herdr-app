import { describe, expect, it, vi } from "vitest";

const spy = vi.hoisted(() => ({ calls: 0 }));
vi.mock("node:crypto", async (orig) => {
  const real = await orig<typeof import("node:crypto")>();
  return { ...real, timingSafeEqual: (a: any, b: any) => { spy.calls++; return real.timingSafeEqual(a, b); } };
});

import { DeviceStore } from "../../src/pairing/devices.ts";
import { State } from "../../src/state.ts";
import { tmpHome } from "../helpers.ts";
import { newKey } from "./helpers.ts";

describe("authenticateDevice constant-time path", () => {
  it("compares the token's hash with every device through timingSafeEqual, matching or not", () => {
    const state = new State({ dir: tmpHome() });
    state.ensure();
    const s = new DeviceStore(state);
    const mk = (n: string) => s.create({ name: n, publicKeyLine: newKey(), fingerprint: "SHA256:x" });
    const a = mk("a"); mk("b"); mk("c");
    spy.calls = 0;
    expect(s.authenticate(a.token)).not.toBeNull(); // the first device matches: still all three compared
    expect(spy.calls).toBe(3);
    spy.calls = 0;
    expect(s.authenticate("wrong-token")).toBeNull();
    expect(spy.calls).toBe(3);
  });
});
