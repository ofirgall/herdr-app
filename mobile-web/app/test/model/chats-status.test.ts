import { describe, expect, it } from "vitest";
import { chatTerminal } from "../../src/model/chats";
import type { TerminalRecord } from "../../src/core";

const term = (state: string, turn: number, seen?: string) =>
  ({ address: "t1", state: "live", status: { state }, turn, labels: seen === undefined ? {} : { "herdr.seen": seen }, session: { agent: "claude", id: "c1" } }) as unknown as TerminalRecord;

describe("chatTerminal status", () => {
  it("is done while the last turn is not seen", () => expect(chatTerminal(term("idle", 3, "2")).status).toBe("done"));
  it("is idle once the last turn is seen", () => expect(chatTerminal(term("idle", 3, "3")).status).toBe("idle"));
  it("keeps working and blocked as the core says", () => {
    expect(chatTerminal(term("working", 3, "2")).status).toBe("working");
    expect(chatTerminal(term("blocked", 3, "2")).status).toBe("blocked");
  });
  it("is idle before the first turn finishes", () => expect(chatTerminal(term("idle", 0)).status).toBe("idle"));
});
