import { describe, expect, it } from "vitest";
import { Core, EventLines, groupOf } from "../../app/src/core";
import { startRelay } from "../../relay/src/relay.ts";

describe("shared sources resolve", () => {
  it("app core exports", () => {
    expect(typeof Core).toBe("function");
    expect(typeof EventLines).toBe("function");
    expect(typeof groupOf).toBe("function");
  });
  it("relay export", () => {
    expect(typeof startRelay).toBe("function");
  });
});
