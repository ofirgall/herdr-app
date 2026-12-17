import { describe, expect, it } from "vitest";
import { machineOfAddress, withMachine } from "../../src/data/address.ts";

describe("machineOfAddress", () => {
  it("names the machine of a remote address and none for this computer's", () => {
    expect(machineOfAddress("devbox/t3")).toBe("devbox");
    expect(machineOfAddress("t3")).toBeNull();
    expect(withMachine({ address: "a/t1", x: 1 })).toEqual({ address: "a/t1", x: 1, machine: "a" });
  });
});
