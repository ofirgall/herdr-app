import { test, expect } from "bun:test";
import { CMD, DONE, WATCH_LABEL, body, isWatched, parseDone, sentinel, stateDir, titleFor } from "../notify.js";

test("sentinels are per local terminal", () => {
  expect(sentinel("/h", "t7")).toBe("/h/.local/state/herdr-notify/hc-t7.watch");
  expect(sentinel("/h", "vps/t7")).toBeNull();
  expect(sentinel("/h", null)).toBeNull();
});

test("done label parses seq and exit status", () => {
  expect(parseDone("1700-42:0")).toEqual({ seq: "1700-42", status: "0" });
  expect(parseDone("1700:130")).toEqual({ seq: "1700", status: "130" });
  expect(parseDone("")).toBeNull();
  expect(parseDone(undefined)).toBeNull();
});

test("title is space|tab", () => {
  const panes = [{ terminal: "t7", tab: "tb2" }];
  const spaces = [{ name: "drift", tabs: [{ id: "tb1", name: "1" }, { id: "tb2", name: "build" }] }];
  expect(titleFor("t7", panes, spaces)).toBe("drift|build");
  expect(titleFor("t9", panes, spaces)).toBe("herdr|t9");
  expect(body("make", "0")).toBe("make finished (exit 0)");
  expect(body("", "1")).toBe("finished (exit 1)");
});

test("constants and state dir", () => {
  expect([WATCH_LABEL, DONE, CMD]).toEqual(["herdr.watch", "notify.done", "notify.cmd"]);
  expect(stateDir("/h")).toBe("/h/.local/state/herdr-notify");
});

test("a terminal is watched while herdr.watch is non-empty", () => {
  expect(isWatched({ "herdr.watch": "1" })).toBe(true);
  expect(isWatched({ "herdr.watch": "" })).toBe(false);
  expect(isWatched({ "notify.watched": "1" })).toBe(false);
  expect(isWatched({})).toBe(false);
  expect(isWatched(undefined)).toBe(false);
});

