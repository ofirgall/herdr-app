import { describe, expect, test } from "bun:test";
import { LEGACY_LINK_PREFIX, LINK_PREFIX, agentLinks, isWebUrl } from "../links.js";

describe("isWebUrl", () => {
  test("accepts http and https only", () => {
    expect(isWebUrl("https://example.com/a?b=1#c")).toBe(true);
    expect(isWebUrl("HTTP://example.com")).toBe(true);
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "ftp://x.com", "data:text/html,x", "//x.com", "https://", "https:///x", "example.com", "", null, undefined, 5, "https://a b.com", "https://a.com/\n", "xhttps://a.com"]) {
      expect(isWebUrl(bad)).toBe(false);
    }
  });
  test("caps length", () => {
    expect(isWebUrl("https://a.com/" + "x".repeat(3000))).toBe(false);
  });
});

describe("agentLinks", () => {
  test("reads legacy ofir.link labels and drops non-web values", () => {
    expect(
      agentLinks({
        "ofir.link.pr": "https://github.com/o/r/pull/1",
        "ofir.link.bad": "javascript:alert(1)",
        "ofir.link.": "https://x.com",
        "ofir.other": "https://y.com",
        "claude.transcript": "/x",
      }),
    ).toEqual({ pr: "https://github.com/o/r/pull/1" });
    expect(agentLinks(undefined)).toEqual({});
  });
  test("reads herdr.link labels", () => {
    expect(agentLinks({ "herdr.link.pr": "https://github.com/o/r/pull/2", "herdr.link.": "https://x.com", "herdr.links.x": "https://y.com" }))
      .toEqual({ pr: "https://github.com/o/r/pull/2" });
    expect(LINK_PREFIX).toBe("herdr.link.");
    expect(LEGACY_LINK_PREFIX).toBe("ofir.link.");
  });
  test("herdr wins over legacy for the same token; other tokens merge", () => {
    expect(agentLinks({
      "ofir.link.pr": "https://old.example/1", "herdr.link.pr": "https://new.example/1", "ofir.link.doc": "https://old.example/d",
    })).toEqual({ pr: "https://new.example/1", doc: "https://old.example/d" });
  });
  test("an empty or unsafe herdr label removes the link, whatever legacy says", () => {
    expect(agentLinks({ "ofir.link.pr": "https://old.example/1", "herdr.link.pr": "" })).toEqual({});
    expect(agentLinks({ "ofir.link.pr": "https://old.example/1", "herdr.link.pr": "javascript:alert(1)" })).toEqual({});
  });
  test("javascript: and other schemes never show, in either prefix", () => {
    expect(agentLinks({ "herdr.link.x": "javascript:alert(1)", "ofir.link.y": "javascript:alert(1)", "herdr.link.z": "data:text/html,x" })).toEqual({});
  });
  test("tokens are [A-Za-z0-9_-]+", () => {
    expect(agentLinks({ "herdr.link.a b": "https://a.example", "herdr.link.a.b": "https://a.example", "herdr.link.A_b-1": "https://a.example" }))
      .toEqual({ "A_b-1": "https://a.example" });
  });
});
