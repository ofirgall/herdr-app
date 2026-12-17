// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import fixture from "../fixtures/pull-requests.json";
import { PrsScreen } from "../../src/ui/screens/Prs";
import { openPrSheet } from "../../src/ui/sheets/PrSheet";
import { openThreadsSheet } from "../../src/ui/sheets/ThreadsSheet";
import { gitSource, opener } from "../../src/ui/git";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { $, $$, byText, click, mount } from "./render";
import { agentRecord, layoutDoc, makeServices, until } from "./setup";

const doc = (patch: Record<string, unknown> = {}) => ({ ...JSON.parse(JSON.stringify(fixture)), polled_at: Date.now() - 40_000, ...patch });

let cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0)) await f();
  closeAllSheets();
  gitSource.value = undefined;
  vi.restoreAllMocks();
});

function Host() {
  const st = sheets.value;
  return st.length ? <>{st[st.length - 1]}</> : null;
}

async function open(prs: unknown, ui: (id: string) => any = () => <PrsScreen />, terminals: unknown[] = []) {
  const env = makeServices({
    vps: {
      terminals,
      setup: (peer) => peer.on("doc.get", (p) => {
        const name = (p as any).name;
        if (name === "herdr.pull-requests") return prs === undefined ? { value: null, version: 0 } : { value: prs, version: 1 };
        if (name === "herdr-app") return { value: layoutDoc, version: 1 };
        return { value: null, version: 0 };
      }),
    },
  });
  await until(() => env.services.machines.get("vps")!.state.status.kind === "connected", "connected");
  const m = await mount(env.services, <><>{ui("vps")}</><Host /></>);
  cleanup.push(m.unmount, () => env.services.machines.dispose());
  return { ...env, ...m };
}

describe("Pull requests screen", () => {
  it("says Loading… until the document is read, and 'No watched repos' without one", async () => {
    const { root } = await open(undefined);
    await until(() => /No watched repos/.test(root.textContent ?? ""), "none");
    expect(root.textContent).toContain("Open a space in a git repository on your computer.");
  });

  it("shows 'No pull requests' for watched repos with nothing to show", async () => {
    const { root } = await open({ polled_at: Date.now(), repos: { "a/b": { open: [], merged: [], error: null } } });
    await until(() => /No pull requests/.test(root.textContent ?? ""), "empty");
  });

  it("shows the subtitle, repos (slug when two share a name), rows and glyphs in the desktop's order", async () => {
    const { root } = await open(doc());
    await until(() => !!$(root, ".pr-row"), "rows");
    expect($(root, ".prs-sub")?.textContent).toMatch(/^4 open · checked (3\d|4\d)s ago$/);
    const names = $$(root, ".pr-repo-head .name").map((e) => e.textContent);
    expect(names).toContain("acme/app");
    expect(names).toContain("other/app");
    expect(names).toContain("docs");
    const r412 = $(root, '.pr-row[data-number="412"]')!;
    expect($(r412, ".pr-id")?.textContent).toBe("#412");
    // conflict, review, threads, bot threads, CI (the desktop row order)
    expect($$(r412, ".pr-glyph").map((g) => g.className.replace("pr-glyph ", "").replace(" pulse", ""))).toEqual(["conflict", "changes", "human_threads", "bot_threads", "ci_fail"]);
    // Draft: ◌#88, failing CI and the threads glyph with 2.
    const r88 = $(root, '.pr-row[data-number="88"]')!;
    expect($(r88, ".pr-id")?.textContent).toBe("◌#88");
    expect($(r88, ".human_threads b")?.textContent).toBe("2");
    expect($(r88, ".ci_fail")).not.toBeNull();
    expect(r88.classList.contains("dim")).toBe(true);
  });

  it("lists merged PRs dimmed after the open ones, and Show merged: off hides them", async () => {
    const { root, store } = await open(doc());
    await until(() => !!$(root, ".pr-row"), "rows");
    const rows = $$(root, ".pr-repo")[0]!.querySelectorAll(".pr-row");
    expect(rows[rows.length - 1]!.getAttribute("data-number")).toBe("38");
    expect(rows[rows.length - 1]!.classList.contains("dim")).toBe(true);
    await click($(root, '[aria-label="Pull requests menu"]'));
    await click(byText(root, "button", "Show merged: on"));
    expect($(root, '.pr-row[data-number="38"]')).toBeNull();
    expect(store.getPref("prs.merged")).toBe("off");
  });

  it("unfolds failing and running checks and the summary under a row's chevron", async () => {
    const { root } = await open(doc());
    await until(() => !!$(root, ".pr-row"), "rows");
    const r = $(root, '.pr-row[data-number="412"]')!;
    expect($(r, ".pr-checks")).toBeNull();
    await click($(r, ".chev-btn"));
    expect($$(r, ".pr-check .name").map((e) => e.textContent)).toEqual(["lint", "e2e (chrome)"]);
    expect($(r, ".pr-summary")?.textContent).toBe("14 passed – 3 skipped");
    expect($(r, ".pr-check")?.getAttribute("href")).toContain("/actions/runs/1");
    // A PR without checks has no chevron.
    expect($(root, '.pr-row[data-number="38"] .chev-btn')).toBeNull();
  });

  it("shows a repo's error under its heading with its previous rows dimmed", async () => {
    const d = doc();
    d.repos["acme/docs"].open = [{ ...d.repos["other/app"].open[0], number: 9 }];
    const { root } = await open(d);
    await until(() => !!$(root, ".pr-row"), "rows");
    const repo = $$(root, ".pr-repo").find((r) => r.getAttribute("aria-label") === "docs")!;
    expect($(repo, ".pr-banner")?.textContent).toContain("GitHub rate limit; retrying in 2 min");
    expect($(repo, ".pr-row")?.classList.contains("dim")).toBe(true);
    expect($(repo, ".warn")).not.toBeNull();
  });

  it("shows a document-level error as a yellow banner with the desktop's wording", async () => {
    const { root } = await open(doc({ error: "GitHub rate limit reached; polling resumes at 14:05 UTC" }));
    await until(() => !!$(root, ".pr-banner"), "banner");
    expect($(root, ".screen > .pr-banner")?.textContent).toBe("⚠ GitHub rate limit reached; polling resumes at 14:05 UTC");
  });

  it("says the computer is not polling when the last check is older than 15 minutes", async () => {
    const { root } = await open(doc({ polled_at: Date.now() - 3 * 3600_000 - 60_000 }));
    await until(() => !!$(root, ".prs-sub")?.textContent, "subtitle");
    expect($(root, ".prs-sub")?.textContent).toBe("4 open · checked 3h ago · your computer is not polling");
  });

  it("shows an unreadable document as 'Pull requests could not be shown' with Copy details", async () => {
    const { root, clipboard } = await open({ repos: [1, 2] });
    await until(() => /could not be shown/.test(root.textContent ?? ""), "unreadable");
    await click(byText(root, "button", "Copy details"));
    expect(clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("repos"));
  });

  it("opens the PR sheet on a tap and a repo's pulls page from its heading", async () => {
    const { root } = await open(doc());
    await until(() => !!$(root, ".pr-row"), "rows");
    await click($(root, '.pr-row[data-number="412"] .pr-main'));
    expect($(root, ".sheet")?.getAttribute("aria-label")).toBe("Pull request");
    closeAllSheets();
    const spy = vi.spyOn(opener, "open").mockImplementation(() => {});
    await click($$(root, ".pr-repo-head")[0]!);
    expect(spy).toHaveBeenCalledWith("https://github.com/acme/app/pulls");
  });

  it("re-reads the document on Refresh (never polls GitHub)", async () => {
    const env = await open(doc());
    await until(() => !!$(env.root, ".pr-row"), "rows");
    const peer = env.peers.get("vps")!;
    const before = peer.calls.filter((c) => c.method === "doc.get").length;
    const next = doc(); next.repos["acme/app"].open = [next.repos["acme/app"].open[2]];
    peer.on("doc.get", (p) => ((p as any).name === "herdr.pull-requests" ? { value: next, version: 2 } : { value: null, version: 0 }));
    await click($(env.root, '[aria-label="Pull requests menu"]'));
    await click(byText(env.root, "button", "Refresh"));
    await until(() => !$(env.root, '.pr-row[data-number="412"]'), "re-read");
    expect(peer.calls.filter((c) => c.method === "doc.get").length).toBeGreaterThan(before);
  });
});

/** Mounts nothing but the sheet host, then opens a sheet the way a screen does. */
async function sheetOf(prs: unknown, show: () => void, terminals: unknown[] = []) {
  const env = await open(prs, () => null, terminals);
  await act(() => { show(); });
  return env;
}

describe("PR sheet", () => {
  const sheet = (n: number, slug = "acme/app") => ({ n, slug });
  const openPr = (prs: unknown, x: { n: number; slug: string }, terminals: unknown[] = []) => sheetOf(prs, () => openPrSheet({ machineId: "vps", repo: x.slug, number: x.n }), terminals);

  it("shows state, title, meta line, description, checks, review, threads and the newest thread", async () => {
    const { root } = await openPr(doc(), sheet(412));
    await until(() => !!$(root, ".pr-title"), "sheet");
    expect($(root, ".pr-title")?.textContent).toContain("DR-1234 add mobile tree");
    expect($(root, ".pr-title .ticket")?.textContent).toBe("DR-1234");
    const meta = $(root, ".pr-meta")!;
    expect(meta.textContent).toContain("#412");
    expect($(meta, ".pr-pill")?.textContent).toBe("open");
    expect(meta.textContent).toContain("+1,284 −317 · 23 files");
    expect($(root, ".pr-desc")?.textContent).toContain("Adds the tree with docs.");
    expect($(root, '[aria-label="Checks"] .pr-line')?.textContent).toBe("14 passed · 1 failed · 1 running · 3 skipped");
    expect($$(root, '[aria-label="Checks"] .pr-check .name').map((c) => c.textContent)).toEqual(["lint", "e2e (chrome)"]);
    expect($$(root, '[aria-label="Checks"] .pr-check .state').map((c) => c.textContent)).toEqual(["failed", "running"]);
    expect($(root, ".pr-review")?.textContent).toContain("Changes sam");
    expect($(root, ".pr-review")?.textContent).toContain("Conflicts");
    expect($$(root, ".pr-chips .chip").map((c) => c.textContent)).toEqual(["sam 2", "bot 1"]);
    const thread = $(root, '[aria-label="Threads"] .pr-thread')!;
    expect(thread.textContent).toContain("sam");
    expect(thread.textContent).toContain("a.ts"); // the newest open thread
  });

  it("a merged PR shows state, title and the meta line only", async () => {
    const { root } = await openPr(doc(), sheet(38));
    await until(() => !!$(root, ".pr-title"), "sheet");
    expect($(root, ".pr-pill")?.textContent).toMatch(/^merged/);
    expect($(root, '[aria-label="Checks"]')).toBeNull();
    expect($(root, '[aria-label="Threads"]')).toBeNull();
    expect($(root, '[aria-label="On this branch"]')).toBeNull();
  });

  it("lists the agents on the PR's branch with their status and space; a tap opens the terminal", async () => {
    gitSource.value = { agent: (a) => (a === "t1" ? { branch: "mobile-tree" } : null), space: (id) => (id === "s-api" ? { branch: "mobile-tree" } : null) };
    const { root } = await openPr(doc(), sheet(412), [agentRecord("t1", "blocked", { turn: 1, seen: 1 })]);
    await until(() => !!$(root, ".pr-where"), "agents");
    const row = $(root, ".pr-where")!;
    expect(row.textContent).toContain("claude");
    expect(row.textContent).toContain("api");
    expect($(row, '[role="img"]')?.getAttribute("aria-label")).toBe("needs you");
    await click(row);
    expect(location.hash).toBe("#/t/vps/t1");
    expect($(root, ".sheet")).toBeNull();
  });

  it("falls back to the spaces on the branch, then to 'No space for this repo'", async () => {
    gitSource.value = { agent: () => null, space: (id) => (id === "s-api" ? { branch: "mobile-tree" } : null) };
    const a = await openPr(doc(), sheet(412));
    await until(() => !!$(a.root, ".pr-where"), "spaces");
    expect($(a.root, ".pr-where")?.textContent).toContain("api");
    await click($(a.root, ".pr-where"));
    expect(location.hash).toBe("#/space/vps/s-api");
    await a.unmount();
    gitSource.value = undefined;
    const b = await openPr(doc(), sheet(412));
    await until(() => !!$(b.root, ".pr-note"), "none");
    expect($(b.root, '[aria-label="On this branch"] .pr-note')?.textContent).toBe("No space for this repo. Open a space in a app checkout first.");
  });

  it("offers Open PR, Checks, Threads, Copy link, and More: Copy branch name and the repo's pull requests", async () => {
    const spy = vi.spyOn(opener, "open").mockImplementation(() => {});
    const { root, clipboard } = await openPr(doc(), sheet(412));
    await until(() => !!$(root, ".pr-actions"), "sheet");
    await click(byText(root, "button", "Open PR"));
    await click(byText(root, "button", "Checks"));
    await click(byText(root, "button", "Threads"));
    expect(spy.mock.calls.map((c) => c[0])).toEqual([
      "https://github.com/acme/app/pull/412", "https://github.com/acme/app/pull/412/checks", "https://github.com/acme/app/pull/412#discussion_r2",
    ]);
    await click(byText(root, "button", "Copy link"));
    expect(clipboard.writeText).toHaveBeenCalledWith("https://github.com/acme/app/pull/412");
    await click(byText(root, "button", "More"));
    await click(byText(root, "button", "Copy branch name"));
    expect(clipboard.writeText).toHaveBeenLastCalledWith("mobile-tree");
    await click(byText(root, "button", "Open the repo's pull requests"));
    expect(spy).toHaveBeenLastCalledWith("https://github.com/acme/app/pulls");
  });

  it("without per-thread data shows 'N threads' and 'N bot'", async () => {
    const d = doc();
    delete d.repos["acme/app"].open[0].unresolved;
    const { root } = await openPr(d, sheet(412));
    await until(() => !!$(root, '[aria-label="Threads"]'), "threads");
    expect($(root, '[aria-label="Threads"] .pr-line')?.textContent).toBe("2 threads · 1 bot");
  });

  it("says so when the PR is no longer in the document", async () => {
    const { root } = await openPr(doc(), sheet(999));
    await until(() => /not in the list/.test(root.textContent ?? ""), "gone");
  });
});

describe("Reviewer threads sheet", () => {
  it("opens from a reviewer chip with the header, threads and a tap opens the comment", async () => {
    const spy = vi.spyOn(opener, "open").mockImplementation(() => {});
    const { root } = await sheetOf(doc(), () => openPrSheet({ machineId: "vps", repo: "acme/app", number: 412 }));
    await until(() => !!$(root, ".pr-chips"), "sheet");
    await click(byText(root, "button", "sam 2"));
    expect($(root, ".sheet")?.getAttribute("aria-label")).toBe("Threads");
    expect($(root, "h2")?.textContent).toBe("sam · 2 unresolved");
    const threads = $$(root, ".pr-threads .pr-thread");
    expect(threads).toHaveLength(2);
    expect(threads[0]!.textContent).toContain("a.ts"); // newest first
    expect(threads[1]!.textContent).toContain("model/tree.ts");
    expect(threads[1]!.textContent).toContain("2 replies");
    await click(threads[1]!);
    expect(spy).toHaveBeenCalledWith("https://github.com/acme/app/pull/412#discussion_r1");
  });

  it("lists bots together and shows 'N more' past 8 threads", async () => {
    const d = doc();
    d.repos["acme/app"].open[0].unresolved = Array.from({ length: 11 }, (_, i) => ({ author: "x", bot: true, at: new Date(Date.now() - i * 60_000).toISOString(), body: `n${i}`, path: "a/b/c.ts", url: `u${i}`, replies: 0 }));
    const { root } = await sheetOf(d, () => openThreadsSheet({ machineId: "vps", repo: "acme/app", number: 412, who: "bot" }));
    await until(() => !!$(root, "h2"), "sheet");
    expect($(root, "h2")?.textContent).toBe("bots · 11 unresolved");
    expect($$(root, ".pr-threads .pr-thread")).toHaveLength(8);
    expect(byText(root, ".pr-note", "3 more")).not.toBeNull();
  });

  it("without per-thread data shows the counts", async () => {
    const d = doc();
    delete d.repos["acme/app"].open[0].unresolved;
    const { root } = await sheetOf(d, () => openThreadsSheet({ machineId: "vps", repo: "acme/app", number: 412 }));
    await until(() => /threads/.test(root.textContent ?? ""), "sheet");
    expect(root.textContent).toContain("2 threads · 1 bot");
  });
});

