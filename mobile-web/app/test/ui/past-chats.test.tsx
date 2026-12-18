// @vitest-environment jsdom
/** Past chats across machines, the chat preview and Resume (design D16; tasks 9.4-9.6). */
import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HostApi, type FetchLike, type MachineTool, type ToolFact } from "../../src/host/api";
import type { HostData } from "../../src/host/data";
import { forgetChats, lastSearch } from "../../src/ui/past-chats";
import { hrefOf } from "../../src/ui/route";
import { ChatScreen } from "../../src/ui/screens/Chat";
import { SearchScreen } from "../../src/ui/screens/Search";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { toasts } from "../../src/ui/toasts";
import { pushEnv } from "../host/fake-push";
import { $, $$, byText, click, mount, typeInto } from "./render";
import { makeServices, tick, until } from "./setup";

const ok: ToolFact = { ok: true, state: "available" };
const noFr: ToolFact = { ok: false, state: "missing", reason: "fr is not installed on nas" };

interface ChatHostOptions {
  tools: Record<string, MachineTool>;
  /** Per machine: ms before it answers. */
  delay?: Record<string, number>;
  /** Per machine: a refusal instead of results. */
  refuse?: Record<string, { status: number; body: unknown }>;
  actions?: string[];
  /** Answers of resume, in order (the last repeats). */
  resume?: { status: number; body: unknown }[];
  preview?: "ok" | "404" | "gone";
}

const row = (machine: string, id: string, o: Record<string, unknown> = {}) => ({
  id, machine, terminal: null, account: "me", at: "2026-12-16T10:00:00Z", timestamp: "2026-12-16T10:00:00Z",
  title: `chat ${id}`, agent: "claude", directory: "/home/me/code/api", message_count: 12, resume_command: ["claude", "--resume", id], ...o,
});

function setup(o: ChatHostOptions, rows: Record<string, ReturnType<typeof row>[]>) {
  const pe = pushEnv({ paired: true, ios: false });
  const calls: { method: string; path: string; query: URLSearchParams; body?: any }[] = [];
  let resumed = 0;
  let previewMisses = 0;
  const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  const fetch: FetchLike = async (input, init) => {
    const url = new URL(input, "https://studio.ts.net");
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const p = url.pathname;
    if (p === "/api/chats" || p.startsWith("/api/chats/") || p === "/api/actions/resume" || p === "/api/new-space/options") {
      calls.push({ method, path: p, query: url.searchParams, body });
    } else return pe.host.fetch(input, init);
    if (p === "/api/chats") {
      const m = url.searchParams.get("machine")!;
      await tick(o.delay?.[m] ?? 0);
      const refused = o.refuse?.[m];
      if (refused) return json(refused.status, refused.body);
      const q = url.searchParams.get("q") ?? "";
      const all = (rows[m] ?? []).filter((r) => !url.searchParams.get("agent") || r.agent === url.searchParams.get("agent"));
      const sessions = all.slice(Number(url.searchParams.get("offset") ?? 0)).map((r) => (q ? { ...r, snippet: "» find the pairing race\n\n  the pairing race is in poll()" } : r));
      return json(200, { machine: m, sessions, total: all.length, facets: {} });
    }
    if (p === "/api/new-space/options") {
      return json(200, { tiles: [], cards: [{ path: "/home/me/code/relay", name: "relay", tags: ["open"] }, { path: "/home/me/code/api", name: "api", tags: [] }], suggestedBranch: "wip", ez: false });
    }
    if (p === "/api/actions/resume") {
      const list = o.resume ?? [{ status: 200, body: { machine: body.machine, terminal: "t90", space: "s-new" } }];
      const r = list[Math.min(resumed++, list.length - 1)]!;
      return json(r.status, r.body);
    }
    const [, , , machine, id] = p.split("/");
    if (o.preview === "gone") return json(404, { error: "not found" });
    if (o.preview === "404" && previewMisses++ === 0) return json(404, { error: "that chat is not in the recent results; search again" });
    return json(200, { machine, id, title: `chat ${id}`, agent: "claude", account: "me", directory: "/home/vps-me/code/api".replace("vps-me", "me"), at: "2026-12-16T10:00:00Z", truncated: false,
      turns: [{ role: "other", text: "..." }, { role: "user", text: "find the pairing race" }, { role: "agent", text: "the Pairing race is in poll()" }] });
  };
  const env = makeServices({ vps: {} }, { extra: { ...pe.extra, api: new HostApi(fetch) } });
  const fake = {
    state: signal("live"), stale: signal(false), tools: signal({ ez: ok, fr: ok, gh: ok, git: ok }), machineTools: signal(o.tools),
    actions: signal(o.actions ?? ["new-space", "resume"]), machine: signal("mbp"),
  } as unknown as HostData;
  const services = Object.create(env.services, { hostData: { get: () => fake } });
  return { ...env, services, calls, fake, chats: () => calls.filter((c) => c.path === "/api/chats") };
}

let cleanup: (() => unknown)[] = [];
beforeEach(() => { forgetChats(); lastSearch.q = ""; location.hash = ""; });
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); closeAllSheets(); toasts.value = []; });

async function search(e: ReturnType<typeof setup>, text = "pairing") {
  const m = await mount(e.services, <><SearchScreen /><SheetHost /></>);
  cleanup.push(m.unmount, () => e.services.machines.dispose());
  await click(byText(m.root, ".seg-item", /Past chats/));
  await typeInto($(m.root, "input.find"), text);
  return m;
}
function SheetHost() { const st = sheets.value; return st.length ? <>{st[st.length - 1]}</> : null; }
const rowsOf = (root: HTMLElement) => $$(root, ".chat-result").map((r) => [r.getAttribute("data-machine"), r.querySelector(".result-name")!.textContent]);
const wait = (cond: () => boolean, what: string) => until(cond, what, 3000);

describe("Past chats: machines answer one by one", () => {
  it("sends one request per machine at once; mbp's results show before vps answers; every row has its machine chip", async () => {
    const e = setup({ tools: { mbp: { reachable: true, fr: ok }, vps: { reachable: true, fr: ok } }, delay: { vps: 600 } },
      { mbp: [row("mbp", "a1")], vps: [row("vps", "b1", { agent: "codex" })] });
    const m = await search(e);
    await wait(() => e.chats().length === 2, "both machines asked");
    expect(e.chats().map((c) => c.query.get("machine")).sort()).toEqual(["mbp", "vps"]);
    expect(e.chats().every((c) => c.query.get("q") === "pairing")).toBe(true);
    await wait(() => $$(m.root, ".chat-result").length === 1, "mbp's row");
    expect(rowsOf(m.root)).toEqual([["mbp", "chat a1"]]);
    expect(byText(m.root, ".chip", /^vps/)!.textContent).toContain("searching…");
    await wait(() => $$(m.root, ".chat-result").length === 2, "vps's row");
    expect(rowsOf(m.root).map((r) => r[0]).sort()).toEqual(["mbp", "vps"]);
    expect($$(m.root, ".machine-tag").map((t) => t.textContent).sort()).toEqual(["mbp", "vps"]);
    expect(byText(m.root, ".chip", /^vps/)!.textContent).toContain("1");
    expect($(m.root, ".snippet")!.textContent).toContain("pairing race");
    expect($(m.root, ".keywords")!.textContent).toContain("agent:dir:date:account:-term");
    expect(byText(m.root, ".seg-item", /Past chats/)!.textContent).toBe("Past chats · 2");
  });

  it("#/search?chats=1 opens on Past chats; plain #/search on Open now", async () => {
    const e = setup({ tools: { mbp: { reachable: true, fr: ok } } }, { mbp: [row("mbp", "a1")] });
    location.hash = "#/search?chats=1";
    const m = await mount(e.services, <SearchScreen />);
    cleanup.push(m.unmount, () => e.services.machines.dispose());
    await wait(() => byText(m.root, ".seg-item", /Past chats/)!.getAttribute("aria-selected") === "true", "past chats tab");
    expect(byText(m.root, ".seg-item", /Open now/)!.getAttribute("aria-selected")).toBe("false");
  });

  it("a card's scope shows as a chip, asks only its machine with the repos and names, and removing it searches everything again", async () => {
    const e = setup({ tools: { mbp: { reachable: true, fr: ok }, vps: { reachable: true, fr: ok } } }, { mbp: [row("mbp", "a1")], vps: [row("vps", "v1")] });
    const repos = Array.from({ length: 10 }, (_, i) => `/w/r${i}`);
    location.hash = hrefOf({ name: "search", chats: true, scope: { machine: "mbp", repos, names: repos.map((r) => r.slice(3)) } });
    const m = await mount(e.services, <SearchScreen />);
    cleanup.push(m.unmount, () => e.services.machines.dispose());
    await wait(() => e.chats().length === 1, "scoped request");
    const q = e.chats()[0]!.query;
    expect(q.get("machine")).toBe("mbp");
    expect(q.getAll("repo")).toEqual(repos);
    expect(q.getAll("name")).toEqual(repos.map((r) => r.slice(3)));
    const chip = $(m.root, "[data-testid=scope-chip]")!;
    expect(chip.textContent).toContain("r0, r1, r2 +7");
    expect(byText(m.root, ".chip", /^vps/)).toBeNull(); // another machine is not offered while scoped
    await click(chip);
    expect($(m.root, "[data-testid=scope-chip]")).toBeNull();
    expect(location.hash).toBe("#/search?chats=1");
    await wait(() => e.chats().length === 3, "unscoped requests");
    const after = e.chats().slice(1);
    expect(after.map((c) => c.query.get("machine")).sort()).toEqual(["mbp", "vps"]);
    expect(after.every((c) => c.query.getAll("repo").length === 0)).toBe(true);
  });

  it("a machine without fr gets a hint line and no request; the others' results show", async () => {
    const e = setup({ tools: { mbp: { reachable: true, fr: ok }, nas: { reachable: true, fr: noFr } } }, { mbp: [row("mbp", "a1")] });
    const m = await search(e);
    await wait(() => $$(m.root, ".chat-result").length === 1, "result");
    expect($$(m.root, ".machine-hint").map((h) => h.textContent)).toEqual(["fr is not installed on nas"]);
    expect(e.chats().map((c) => c.query.get("machine"))).toEqual(["mbp"]);
    expect(byText(m.root, ".chip", /^nas/)!.textContent).toContain("no fr");
  });

  it("a 503 fr from one machine turns into its hint line; another failing is an error line", async () => {
    const e = setup({
      tools: { mbp: { reachable: true, fr: ok }, vps: { reachable: true, fr: ok }, kit: { reachable: true, fr: ok } },
      refuse: { vps: { status: 503, body: { unavailable: "fr", machine: "vps", error: "fr 0.1 is too old (needs 0.4)" } }, kit: { status: 500, body: { error: "boom" } } },
    }, { mbp: [row("mbp", "a1")] });
    const m = await search(e);
    await wait(() => !!$(m.root, ".machine-hint") && !!$(m.root, ".error-line"), "lines");
    expect($(m.root, ".machine-hint")!.textContent).toBe("fr 0.1 is too old (needs 0.4)");
    expect($(m.root, ".error-line")!.textContent).toContain("boom");
    expect(rowsOf(m.root)).toEqual([["mbp", "chat a1"]]);
  });

  it("an unreachable machine says so on its chip and is not asked; Past chats is off only when no machine has fr", async () => {
    const e = setup({ tools: { mbp: { reachable: true, fr: ok }, vps: { reachable: false, fr: null } } }, { mbp: [row("mbp", "a1")] });
    const m = await search(e);
    await wait(() => $$(m.root, ".chat-result").length === 1, "result");
    expect(byText(m.root, ".chip", /^vps/)!.textContent).toContain("not connected");
    expect(e.chats().map((c) => c.query.get("machine"))).toEqual(["mbp"]);

    const none = setup({ tools: { mbp: { reachable: true, fr: { ok: false, state: "missing", reason: "fr is not installed on mbp" } } } }, {});
    const m2 = await mount(none.services, <SearchScreen />);
    cleanup.push(m2.unmount, () => none.services.machines.dispose());
    const past = byText(m2.root, ".seg-item", "Past chats")!;
    expect(past.hasAttribute("disabled")).toBe(true);
    expect($(m2.root, ".seg-note")!.textContent).toBe("fr is not installed on mbp");
  });

  it("the machine filter asks only that machine", async () => {
    const e = setup({ tools: { mbp: { reachable: true, fr: ok }, vps: { reachable: true, fr: ok } } }, { mbp: [row("mbp", "a1")], vps: [row("vps", "b1")] });
    const m = await search(e);
    await wait(() => $$(m.root, ".chat-result").length === 2, "both");
    const before = e.chats().length;
    await click(byText(m.root, ".chip", /^vps/));
    await wait(() => e.chats().length > before, "refetch");
    await wait(() => rowsOf(m.root).length === 1, "only vps");
    expect(rowsOf(m.root)).toEqual([["vps", "chat b1"]]);
    expect(e.chats().slice(before).map((c) => c.query.get("machine"))).toEqual(["vps"]);
  });

  it("'● open' is matched per machine: the same id on another machine stays a plain row; an open chat links to its terminal", async () => {
    const e = setup({ tools: { mbp: { reachable: true, fr: ok }, vps: { reachable: true, fr: ok } } },
      { mbp: [row("mbp", "same", { terminal: "t3" })], vps: [row("vps", "same")] });
    const m = await search(e);
    await wait(() => $$(m.root, ".chat-result").length === 2, "both");
    const mbp = $$(m.root, ".chat-result").find((r) => r.dataset.machine === "mbp")!;
    const vps = $$(m.root, ".chat-result").find((r) => r.dataset.machine === "vps")!;
    expect(mbp.querySelector(".open-now")!.textContent).toBe("● open");
    expect(mbp.getAttribute("href")).toBe("#/t/mbp/t3");
    expect(vps.querySelector(".open-now")).toBeNull();
    expect(vps.querySelector(".msgs")!.textContent).toBe("12 msg");
    expect(vps.getAttribute("href")).toBe("#/chat/vps/same");
  });

  it("agent chips come from the results; a tap filters", async () => {
    const e = setup({ tools: { mbp: { reachable: true, fr: ok } } }, { mbp: [row("mbp", "a1"), row("mbp", "a2", { agent: "codex" })] });
    const m = await search(e);
    await wait(() => $$(m.root, ".chat-result").length === 2, "rows");
    expect($$(m.root, '[aria-label="Agents"] .chip').map((c) => c.textContent)).toEqual(["all agents", "claude", "codex"]);
    await click(byText(m.root, ".chip", "codex"));
    await wait(() => rowsOf(m.root).length === 1, "filtered");
    expect(e.chats().at(-1)!.query.get("agent")).toBe("codex");
    expect($$(m.root, '[aria-label="Agents"] .chip')).toHaveLength(3);
  });

  it("Nothing matches. when every asked machine is empty", async () => {
    const e = setup({ tools: { mbp: { reachable: true, fr: ok } } }, { mbp: [] });
    const m = await search(e, "zzz");
    await wait(() => (m.root.textContent ?? "").includes("Nothing matches."), "empty");
  });
});

describe("Chat preview", () => {
  const open = async (e: ReturnType<typeof setup>, machine: string, id: string) => {
    const m = await mount(e.services, <ChatScreen machineId={machine} id={id} />);
    cleanup.push(m.unmount, () => e.services.machines.dispose());
    return m;
  };

  it("shows the header with the machine, the turns with the search words marked and 'you' bubbles", async () => {
    const e = setup({ tools: { vps: { reachable: true, fr: ok } } }, { vps: [row("vps", "b1")] });
    const s = await search(e);
    await wait(() => $$(s.root, ".chat-result").length === 1, "row");
    await s.unmount();
    const m = await open(e, "vps", "b1");
    await wait(() => $$(m.root, ".turn").length === 3, "turns");
    expect(e.calls.find((c) => c.path === "/api/chats/vps/b1")!.query.get("q")).toBe("pairing");
    expect($(m.root, ".machine-tag")!.textContent).toBe("vps");
    expect($(m.root, ".chat-path")!.textContent).toBe("~/code/api");
    expect($$(m.root, "mark").map((x) => x.textContent)).toEqual(["pairing", "Pairing"]);
    expect($(m.root, ".turn-user .turn-who")!.textContent).toBe("you");
  });

  it("a host without the route shows the result's own fields; a 404 re-runs the search on that machine first", async () => {
    const e = setup({ tools: { vps: { reachable: true, fr: ok } }, preview: "gone" }, { vps: [row("vps", "b1")] });
    const s = await search(e);
    await wait(() => $$(s.root, ".chat-result").length === 1, "row");
    await s.unmount();
    const m = await open(e, "vps", "b1");
    await wait(() => !(m.root.textContent ?? "").includes("loading…"), "settled");
    expect($(m.root, ".chat-title")!.textContent).toBe("chat b1");
    expect($$(m.root, ".turn")).toHaveLength(1);

    forgetChats();
    const e2 = setup({ tools: { vps: { reachable: true, fr: ok } }, preview: "404" }, { vps: [row("vps", "b1")] });
    lastSearch.q = "pairing";
    const m2 = await open(e2, "vps", "b1");
    await wait(() => $$(m2.root, ".turn").length === 3, "turns after re-search");
    expect(e2.calls.map((c) => c.path)).toEqual(["/api/chats/vps/b1", "/api/chats", "/api/chats/vps/b1"]);
    expect(e2.calls[1]!.query.get("machine")).toBe("vps");
  });
});

describe("Resume", () => {
  const preview = async (e: ReturnType<typeof setup>, machine: string, id: string) => {
    const s = await search(e);
    await wait(() => $$(s.root, ".chat-result").length >= 1, "row");
    await s.unmount();
    const m = await mount(e.services, <><ChatScreen machineId={machine} id={id} /><SheetHost /></>);
    cleanup.push(m.unmount);
    await wait(() => $$(m.root, ".turn").length === 3, "turns");
    return m;
  };

  it("a remote machine's chat: the request carries its machine and the opened terminal is on that machine", async () => {
    const e = setup({ tools: { mbp: { reachable: true, fr: ok }, vps: { reachable: true, fr: ok } } }, { vps: [row("vps", "b1")], mbp: [] });
    const m = await preview(e, "vps", "b1");
    await click(byText(m.root, "button", "Resume"));
    await wait(() => location.hash === "#/t/vps/t90", "navigated");
    const post = e.calls.find((c) => c.path === "/api/actions/resume")!;
    expect(post.body).toMatchObject({ machine: "vps", id: "b1" });
    expect(typeof post.body.requestId).toBe("string");
    expect(post.body.folder).toBeUndefined();
  });

  it("an open chat goes to its terminal and starts nothing; a focus answer goes to that terminal", async () => {
    const e = setup({ tools: { vps: { reachable: true, fr: ok } }, resume: [{ status: 200, body: { machine: "vps", focus: "t5" } }] }, { vps: [row("vps", "b1", { terminal: "t7" }), row("vps", "b2")] });
    const m = await preview(e, "vps", "b1");
    await click(byText(m.root, "button", "Resume"));
    await wait(() => location.hash === "#/t/vps/t7", "terminal");
    expect(e.calls.some((c) => c.path === "/api/actions/resume")).toBe(false);
    await m.unmount();
    const m2 = await mount(e.services, <ChatScreen machineId="vps" id="b2" />);
    cleanup.push(m2.unmount);
    await wait(() => $$(m2.root, ".turn").length === 3, "turns");
    await click(byText(m2.root, "button", "Resume"));
    await wait(() => location.hash === "#/t/vps/t5", "focused");
  });

  it("an error shows the host's wording and a retry sends the same requestId", async () => {
    const e = setup({
      tools: { vps: { reachable: true, fr: ok } },
      resume: [{ status: 409, body: { error: "fr has no resume command for kimi" } }, { status: 200, body: { machine: "vps", terminal: "t91", space: "s" } }],
    }, { vps: [row("vps", "b1")] });
    const m = await preview(e, "vps", "b1");
    await click(byText(m.root, "button", "Resume"));
    await wait(() => !!$(m.root, ".error"), "error");
    expect($(m.root, ".error")!.textContent).toBe("fr has no resume command for kimi");
    expect(toasts.value.some((t) => t.error && t.text.includes("no resume command"))).toBe(true);
    await click(byText(m.root, "button", "Resume"));
    await wait(() => location.hash === "#/t/vps/t91", "retried");
    const posts = e.calls.filter((c) => c.path === "/api/actions/resume");
    expect(posts).toHaveLength(2);
    expect(posts[1]!.body.requestId).toBe(posts[0]!.body.requestId);
  });

  it("Resume on… offers only the chat's machine's folders (and its own), and sends the chosen folder", async () => {
    const e = setup({ tools: { mbp: { reachable: true, fr: ok }, vps: { reachable: true, fr: ok } } }, { vps: [row("vps", "b1")], mbp: [] });
    const m = await preview(e, "vps", "b1");
    await click(byText(m.root, "button", "Resume on…"));
    await wait(() => $$(m.root, ".folder").length === 2, "folders");
    expect(e.calls.find((c) => c.path === "/api/new-space/options")!.query.get("machine")).toBe("vps");
    expect($$(m.root, ".folder-path").map((f) => f.textContent)).toEqual(["~/code/api", "~/code/relay"]);
    await click($$(m.root, ".folder")[1]!);
    await wait(() => location.hash === "#/t/vps/t90", "navigated");
    expect(e.calls.find((c) => c.path === "/api/actions/resume")!.body).toMatchObject({ machine: "vps", id: "b1", folder: "/home/me/code/relay" });
  });

  it("Resume is off, with the reason, when the machine has no fr", async () => {
    const e = setup({ tools: { vps: { reachable: true, fr: ok } }, actions: ["new-space"] }, { vps: [row("vps", "b1")] });
    const s = await search(e);
    await wait(() => $$(s.root, ".chat-result").length === 1, "row");
    await s.unmount();
    const m = await mount(e.services, <ChatScreen machineId="vps" id="b1" />);
    cleanup.push(m.unmount);
    await wait(() => $$(m.root, ".turn").length === 3, "turns");
    expect(byText(m.root, "button", "Resume")!.hasAttribute("disabled")).toBe(true);
    expect($(m.root, ".bar-note")!.textContent).toContain("newer Herdr host");
  });
});

