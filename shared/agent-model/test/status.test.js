import { describe, expect, test } from "bun:test";
import { DONE_COLOR, URGENCY, inboxGroup, isPinned, mostUrgent, reviewProgress, statusSummary } from "../status.js";

describe("mostUrgent", () => {
  test("blocked > working > done > idle", () => {
    expect(URGENCY).toEqual(["blocked", "working", "done", "idle"]);
    expect(mostUrgent(["idle", "working", "blocked"])).toBe("blocked");
    expect(mostUrgent(["idle", "done", "working"])).toBe("working");
    expect(mostUrgent(["idle", "done"])).toBe("done");
    expect(mostUrgent(["idle"])).toBe("idle");
  });
  test("none", () => {
    expect(mostUrgent([])).toBeNull();
    expect(mostUrgent(["unknown"])).toBeNull();
    expect(mostUrgent(undefined)).toBeNull();
  });
});

test("statusSummary counts by urgency", () => {
  expect(statusSummary([{ status: "idle" }, { status: "blocked" }, { status: "idle" }]))
    .toEqual([{ status: "blocked", count: 1 }, { status: "idle", count: 2 }]);
  expect(statusSummary([])).toEqual([]);
});

test("reviewProgress reads the codediff labels", () => {
  expect(reviewProgress({ "codediff.left": "3", "codediff.total": "10" })).toEqual({ left: 3, total: 10 });
  expect(reviewProgress({ "codediff.left": "0", "codediff.total": "4" })).toEqual({ left: 0, total: 4 });
  expect(reviewProgress({ "codediff.left": "9", "codediff.total": "4" })).toEqual({ left: 4, total: 4 });
  expect(reviewProgress({ "codediff.total": "4" })).toBeNull();
  expect(reviewProgress({ "codediff.left": "0", "codediff.total": "0" })).toBeNull();
  expect(reviewProgress(undefined)).toBeNull();
});

describe("inboxGroup (docs/labels.md)", () => {
  const seen = (n) => ({ "herdr.seen": String(n) });
  test("blocked or error needs you, whatever the labels say", () => {
    expect(inboxGroup({ status: "blocked", turn: 1, labels: seen(5) })).toBe("needs-you");
    expect(inboxGroup({ status: "error", turn: 0 })).toBe("needs-you");
  });
  test("working is working", () => {
    expect(inboxGroup({ status: "working", turn: 9, labels: seen(1) })).toBe("working");
  });
  test("turn > herdr.seen is done, else idle", () => {
    expect(inboxGroup({ status: "idle", turn: 3, labels: seen(2) })).toBe("done");
    expect(inboxGroup({ status: "done", turn: 3, labels: seen(3) })).toBe("idle");
    expect(inboxGroup({ status: "idle", turn: 2, labels: seen(3) })).toBe("idle");
    expect(inboxGroup({ status: "idle", turn: 1, labels: seen(0) })).toBe("done");
  });
  test("a missing or malformed herdr.seen is the caller's fallback, never 0", () => {
    expect(inboxGroup({ status: "idle", turn: 1, labels: {} })).toBeNull();
    expect(inboxGroup({ status: "idle", turn: 1 })).toBeNull();
    expect(inboxGroup({ status: "idle", turn: 1, labels: { "herdr.seen": "" } })).toBeNull();
    expect(inboxGroup({ status: "idle", turn: 1, labels: { "herdr.seen": "x" } })).toBeNull();
    expect(inboxGroup({ status: "idle", labels: seen(1) })).toBeNull();
  });
});

test("isPinned: present and non-empty", () => {
  expect(isPinned({ "herdr.pinned": "1" })).toBe(true);
  expect(isPinned({ "herdr.pinned": "" })).toBe(false);
  expect(isPinned({})).toBe(false);
  expect(isPinned(undefined)).toBe(false);
});

test("DONE_COLOR", () => expect(DONE_COLOR).toBe("#3fb97f"));
