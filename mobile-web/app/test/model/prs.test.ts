import { describe, expect, it } from "vitest";
import { PR_GLYPHS } from "@herdr/agent-model/pull-requests.js";
import { buildPrSheet, buildPrsModel, checkedAgo, findPr, prChecks, reviewerThreads, rowGlyphs, type PrsModel } from "../../src/model/prs";
import doc from "../fixtures/pull-requests.json";

const POLLED = 1750000240000;
const ok = (m: PrsModel) => { if (m.kind !== "ok") throw new Error(`not ok: ${m.kind}`); return m; };
const NOW = POLLED + 40_000;

describe("buildPrsModel", () => {
  it("says N open · checked Ns ago", () => {
    const m = ok(buildPrsModel(doc, { now: NOW }));
    expect(m.subtitle).toBe("4 open · checked 40s ago");
    expect(m.notPolling).toBe(false);
    expect(m.banner).toBeNull();
  });

  it("says when the computer is not polling", () => {
    const m = ok(buildPrsModel(doc, { now: POLLED + 3 * 3600_000 }));
    expect(m.subtitle).toBe("4 open · checked 3h ago · your computer is not polling");
    expect(ok(buildPrsModel(doc, { now: POLLED + 15 * 60_000 })).notPolling).toBe(false);
    expect(ok(buildPrsModel(doc, { now: POLLED + 15 * 60_000 + 1 })).notPolling).toBe(true);
  });

  it("handles no document, no repos, no polled_at", () => {
    expect(buildPrsModel(null, { now: NOW })).toMatchObject({ kind: "none", title: "No watched repos", hint: "Open a space in a git repository on your computer." });
    expect(buildPrsModel({ v: 1, repos: {} }, { now: NOW }).kind).toBe("none");
    expect(ok(buildPrsModel({ v: 1, repos: { "a/b": { open: [], merged: [] } } }, { now: NOW })).empty).toBe(true);
    expect(ok(buildPrsModel({ v: 1, repos: { "a/b": { open: [], merged: [] } } }, { now: NOW })).subtitle).toBe("0 open · not checked yet");
  });

  it("shows an unreadable document with details", () => {
    const m = buildPrsModel({ v: 1, repos: [1] }, { now: NOW });
    expect(m).toMatchObject({ kind: "unreadable", title: "Pull requests could not be shown" });
    expect(buildPrsModel("nope", { now: NOW }).kind).toBe("unreadable");
  });

  it("disambiguates repo names and counts open", () => {
    const m = ok(buildPrsModel(doc, { now: NOW }));
    expect(m.repos.map((r) => [r.name, r.open])).toEqual([["acme/app", 3], ["docs", 0], ["other/app", 1]]);
    expect(m.repos[0]!.url).toBe("https://github.com/acme/app/pulls");
  });

  it("orders open newest first, then merged dimmed", () => {
    const rows = ok(buildPrsModel(doc, { now: NOW })).repos[0]!.rows;
    expect(rows.map((r) => r.number)).toEqual([412, 41, 88, 38]);
    expect(rows.map((r) => r.dim)).toEqual([false, false, true, true]);
    expect(rows[3]!.merged).toBe(true);
    const hidden = ok(buildPrsModel(doc, { now: NOW, showMerged: false })).repos[0]!.rows;
    expect(hidden.map((r) => r.number)).toEqual([412, 41, 88]);
  });

  it("draft with failing CI and 2 human threads", () => {
    const r = ok(buildPrsModel(doc, { now: NOW })).repos[0]!.rows.find((x) => x.number === 88)!;
    expect(r.label).toBe("◌#88");
    expect(r.draft).toBe(true);
    expect(r.glyphs.map((g) => [g.kind, g.count])).toEqual([["threads", 2], ["ci", undefined]]);
    expect(r.glyphs[1]!.text).toBe("");
    expect(r.glyphs[1]!.color).toBe("ci_fail");
  });

  it("orders glyphs: conflict, review, threads, bot, ci", () => {
    const r = ok(buildPrsModel(doc, { now: NOW })).repos[0]!.rows.find((x) => x.number === 412)!;
    expect(r.glyphs.map((g) => g.kind)).toEqual(["conflict", "review", "threads", "bot", "ci"]);
    expect(rowGlyphs({ number: 1, merged_at: "2025-01-01T00:00:00Z", ci: "pass", review: "approved" }).map((g) => g.kind)).toEqual(["merged"]);
    expect(rowGlyphs({ number: 1, queued: "queued" }).map((g) => g.kind)).toEqual(["queued"]);
  });

  it("a repo error shows under its heading and dims its rows", () => {
    const docs = ok(buildPrsModel(doc, { now: NOW })).repos[1]!;
    expect(docs.error).toBe("GitHub rate limit; retrying in 2 min");
    const kept = { v: 1, polled_at: POLLED, repos: { "a/b": { open: [{ number: 5, title: "x", branch: "x" }], merged: [], error: "boom\nsecond line" } } };
    const r = ok(buildPrsModel(kept, { now: NOW })).repos[0]!;
    expect(r.error).toBe("boom");
    expect(r.rows[0]!.dim).toBe(true);
  });

  it("a document error is a banner with the desktop's wording", () => {
    const m = ok(buildPrsModel({ ...doc, error: "GitHub rate limit reached; polling resumes at 14:05 UTC" }, { now: NOW }));
    expect(m.banner).toEqual({ kind: "error", text: "GitHub rate limit reached; polling resumes at 14:05 UTC" });
    const gh = ok(buildPrsModel({ ...doc, error: "gh not found: install the GitHub CLI and run `gh auth login`" }, { now: NOW }));
    expect(gh.banner?.text).toMatch(/^gh not found/);
  });

  it("skips malformed PRs and never throws", () => {
    const odd = { v: 1, repos: { "a/b": { open: [null, 3, { title: "no number" }, { number: 9, title: 4, checks: "x", ci_counts: 5 }], merged: "x" }, "c/d": 5 } };
    const m = ok(buildPrsModel(odd, { now: NOW }));
    expect(m.repos).toHaveLength(1);
    expect(m.repos[0]!.rows.map((r) => r.number)).toEqual([9]);
  });
});

describe("checks", () => {
  it("lists failing then running and the summary", () => {
    const c = prChecks(doc.repos["acme/app"].open[0])!;
    expect(c.items.map((i) => [i.name, i.state])).toEqual([["lint", "fail"], ["e2e (chrome)", "running"]]);
    expect(c.summary).toBe("14 passed – 3 skipped");
    expect(c.pageUrl).toBe("https://github.com/acme/app/pull/412/checks");
    expect(c.items[0]!.url).toBe("https://github.com/acme/app/actions/runs/1");
  });

  it("adds +N more for checks the doc did not list, and none when there are none", () => {
    const c = prChecks({ url: "u", ci_counts: { pass: 14, fail: 3, pending: 1, skipped: 3 }, checks: [{ name: "a", state: "failure" }, { name: "b", state: "failure" }] })!;
    expect(c.summary).toBe("14 passed – 3 skipped +2 more");
    expect(prChecks({ ci_counts: { pass: 0, fail: 0, pending: 0, skipped: 0 }, checks: [] })).toBeNull();
    const row = ok(buildPrsModel(doc, { now: NOW })).repos[0]!.rows.find((r) => r.number === 38)!;
    expect(row.checks).toBeNull();
  });
});

describe("checkedAgo", () => {
  it("is coarse", () => {
    expect([0, 40_000, 5 * 60_000, 3 * 3600_000, 2 * 86400_000].map(checkedAgo)).toEqual(["0s", "40s", "5m", "3h", "2d"]);
  });
});

describe("buildPrSheet", () => {
  const pr = doc.repos["acme/app"].open[0];
  const created = Date.parse("2025-06-15T09:00:00Z");
  const sheet = buildPrSheet(pr, { now: created + 2 * 3600_000, slug: "acme/app", ticketBase: "https://t.example/browse/" });

  it("has state, title with ticket links, and meta", () => {
    expect(sheet.state).toBe("open");
    expect(sheet.pill).toBe("open");
    expect(sheet.words[0]).toMatchObject({ text: "DR-1234", ticket: "DR-1234", url: "https://t.example/browse/DR-1234" });
    expect(sheet.author).toBe("me");
    expect(sheet.diff).toBe("+1,284 −317 · 23 files");
    expect(sheet.age).toBe("2h");
  });

  it("cuts the description to plain text", () => {
    expect(sheet.description).toBe("Adds the tree with docs.\n\nSecond paragraph.");
    const long = buildPrSheet({ ...pr, body: "x".repeat(500) }, { now: created });
    expect(long.description.length).toBe(280);
  });

  it("has the checks block", () => {
    expect(sheet.checks).toMatchObject({ summary: "14 passed · 1 failed · 1 running · 3 skipped", more: 0, empty: null });
    expect(sheet.checks!.items).toHaveLength(2);
    const none = buildPrSheet({ ...pr, ci: "pass", ci_counts: { pass: 3, fail: 0, pending: 0, skipped: 0 }, checks: [] }, { now: created });
    expect(none.checks!.empty).toBe("Nothing failing");
    const run = buildPrSheet({ ...pr, ci: "pending", ci_counts: { pass: 3, fail: 0, pending: 1, skipped: 0 }, checks: [] }, { now: created });
    expect(run.checks!.empty).toBe("Running…");
  });

  it("caps listed checks at 8", () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ name: `c${i}`, state: "failure", url: "" }));
    const s = buildPrSheet({ ...pr, ci_counts: { pass: 0, fail: 11, pending: 0, skipped: 0 }, checks: many }, { now: created });
    expect(s.checks!.items).toHaveLength(8);
    expect(s.checks!.more).toBe(3);
  });

  it("has review word with who, and conflicts", () => {
    expect(sheet.review).toEqual({ word: "Changes", who: ["sam"] });
    expect(sheet.conflicts).toBe(true);
    expect(buildPrSheet({ ...pr, review: "approved", conflict: false }, { now: created })).toMatchObject({ review: { word: "Approved", who: [] }, conflicts: false });
    expect(buildPrSheet({ ...pr, review: "required" }, { now: created }).review?.word).toBe("Review");
    expect(buildPrSheet({ ...pr, review: null }, { now: created }).review).toBeNull();
  });

  it("has reviewer chips (bots last as bot) and the newest thread", () => {
    expect(sheet.chips).toEqual([{ who: "sam", bot: false, count: 2 }, { who: "bot", bot: true, count: 1 }]);
    expect(sheet.newestThread).toMatchObject({ author: "sam", path: "a.ts", body: "Rename this.", replies: null });
    expect(sheet.newestThread!.url).toBe("https://github.com/acme/app/pull/412#discussion_r2");
  });

  it("falls back to N threads and N bot without per-thread data", () => {
    const { unresolved, ...bare } = pr as any;
    const s = buildPrSheet(bare, { now: created });
    expect(s.chips).toBeNull();
    expect(s.threadsFallback).toEqual(["2 threads", "1 bot"]);
  });

  it("a merged PR has state, title and meta only", () => {
    const m = buildPrSheet({ ...doc.repos["acme/app"].merged[0], body: "text", conflict: true, review: "approved" }, { now: Date.parse("2025-06-14T20:30:00Z") });
    expect(m.state).toBe("merged");
    expect(m.pill).toBe("merged 2h");
    expect(m).toMatchObject({ merged: true, description: "", checks: null, review: null, conflicts: false, chips: null, newestThread: null, threadsFallback: [] });
  });

  it("pill words for draft, queued, closed", () => {
    expect(buildPrSheet({ number: 1, draft: true }, { now: 0 }).pill).toBe("draft");
    expect(buildPrSheet({ number: 1, queued: "queued" }, { now: 0 }).pill).toBe("queued");
    expect(buildPrSheet({ number: 1, state: "closed" }, { now: 0 }).pill).toBe("closed");
  });
});

describe("reviewerThreads", () => {
  const pr = doc.repos["acme/app"].open[0];
  const now = Date.parse("2025-06-15T12:00:00Z");

  it("header, newest first, path tail, replies, age", () => {
    const t = reviewerThreads(pr, "sam", now)!;
    expect(t.header).toBe("sam · 2 unresolved");
    expect(t.threads.map((x) => x.body)).toEqual(["Rename this.", "Why not use the shared helper?"]);
    expect(t.threads[1]).toMatchObject({ path: "model/tree.ts", replies: "2 replies", age: "2h" });
    expect(t.more).toBe(0);
  });

  it("bots together, 8 max with N more, comment cut at 320", () => {
    const unresolved = Array.from({ length: 10 }, (_, i) => ({ author: "x", bot: true, at: `2025-06-15T0${i % 10}:00:00Z`, body: "y".repeat(400), path: "a/b/c.ts", url: "u", replies: 1 }));
    const t = reviewerThreads({ ...pr, unresolved }, "bot", now)!;
    expect(t.header).toBe("bots · 10 unresolved");
    expect(t.threads).toHaveLength(8);
    expect(t.more).toBe(2);
    expect(t.threads[0]!.body).toHaveLength(320);
    expect(t.threads[0]!.replies).toBe("1 reply");
  });

  it("is null without data or for an unknown reviewer", () => {
    expect(reviewerThreads({ ...pr, unresolved: undefined }, "sam", now)).toBeNull();
    expect(reviewerThreads(pr, "nobody", now)).toBeNull();
  });
});

describe("findPr", () => {
  it("finds an open or merged PR by number", () => {
    expect(findPr(doc, 412)?.slug).toBe("acme/app");
    expect(findPr(doc, 38)?.pr.title).toBe("Add retry");
    expect(findPr(doc, 7, "acme/app")).toBeNull();
    expect(findPr(null, 1)).toBeNull();
  });
});
