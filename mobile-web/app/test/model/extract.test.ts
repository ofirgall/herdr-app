import { describe, expect, it } from "vitest";
import { extractText, trimTrail } from "../../src/model/extract";

describe("extractText", () => {
  it("collects urls newest first, without sentence punctuation", () => {
    const t = [
      "see https://github.com/acme/app/pull/412.",
      "and (https://example.com/a_(b)) then",
      "or http://127.0.0.1:5174/x?y=1, plus www.example.org/docs;",
      "dup https://github.com/acme/app/pull/412",
    ].join("\n");
    // a repeat counts where it was seen last
    expect(extractText(t).urls).toEqual([
      "https://github.com/acme/app/pull/412",
      "https://www.example.org/docs",
      "http://127.0.0.1:5174/x?y=1",
      "https://example.com/a_(b)",
    ]);
  });

  it("collects paths with line and column", () => {
    const t = "error at /Users/me/app/src/main.rs:42:7\n  --> ./src/lib.rs:10\nsee ~/notes/todo.md, ../x/y and src/model/tree.ts.";
    const { paths } = extractText(t);
    expect(paths).toEqual([
      { path: "src/model/tree.ts" },
      { path: "../x/y" },
      { path: "~/notes/todo.md" },
      { path: "./src/lib.rs", line: 10 },
      { path: "/Users/me/app/src/main.rs", line: 42, col: 7 },
    ]);
  });

  it("does not take and/or, urls or a lone slash for paths", () => {
    const { paths, urls } = extractText("use and/or here, a / b, https://example.com/foo/bar.html done");
    expect(paths).toEqual([]);
    expect(urls).toEqual(["https://example.com/foo/bar.html"]);
  });

  it("collects words without the urls and paths inside them", () => {
    const { words } = extractText("cargo build finished in 12s at /tmp/x/y https://a.io/zzz building");
    expect(words).toEqual(["building", "12s", "finished", "build", "cargo"]);
    expect(words).not.toContain("zzz");
    expect(words).not.toContain("tmp");
    expect(words).not.toContain("in"); // too short
  });

  it("repeats nothing, honors the limit and minimum word length", () => {
    const t = "alpha beta alpha gamma delta";
    expect(extractText(t).words).toEqual(["delta", "gamma", "alpha", "beta"]);
    expect(extractText(t, { limit: 2 }).words).toEqual(["delta", "gamma"]);
    expect(extractText(t, { minWord: 5 }).words).toEqual(["delta", "gamma", "alpha"]);
  });

  it("is empty for empty text and keeps identifiers", () => {
    expect(extractText("")).toEqual({ urls: [], paths: [], words: [] });
    expect(extractText("my_var some-thing 12345").words).toEqual(["some-thing", "my_var"]);
  });

  it("trimTrail keeps balanced brackets", () => {
    expect(trimTrail("https://x.io/a_(b).")).toBe("https://x.io/a_(b)");
    expect(trimTrail("https://x.io/a)")).toBe("https://x.io/a");
    expect(trimTrail("")).toBe("");
  });
});
