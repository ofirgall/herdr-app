// @vitest-environment jsdom
/** The agent sheet's transcript blocks (tasks 4.6, 4.7) and watching (8.2), over the demo host with a spying fetch. */
import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { demoHostFetch } from "../../src/demo/host";
import { HostApi, type FetchLike } from "../../src/host/api";
import { PairingStore } from "../../src/host/pairing";
import { activity } from "../../src/ui/rows/activity";
import { gitSource, treeHost } from "../../src/ui/git";
import { HostWiring } from "../../src/ui/host-wiring";
import { TerminalScreen, type ViewFactory } from "../../src/ui/screens/Terminal";
import { closeAllSheets, sheets } from "../../src/ui/sheets";
import { clearPeekCache, clearWatchOverrides, openAgentSheet } from "../../src/ui/sheets/AgentSheet";
import { toasts } from "../../src/ui/toasts";
import { $, $$, byText, click, mount } from "./render";
import { agentRecord, config, makeServices, MemoryStorage, until } from "./setup";

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});

let cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0)) await f();
  closeAllSheets(); clearPeekCache(); clearWatchOverrides();
  gitSource.value = undefined; treeHost.value = undefined; activity.value = new Map(); toasts.value = [];
  history.replaceState(null, "", "#/");
});

const Top = () => <>{sheets.value.at(-1)}</>;
interface Call { method: string; path: string; body?: any }

async function setup(o: { hideText?: boolean; records?: any[]; slowPeek?: boolean; answers?: Record<string, unknown> } = {}) {
  const calls: Call[] = [];
  const inner = demoHostFetch({ machines: () => [], excluded: () => [] });
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const fetchImpl: FetchLike = async (input, init) => {
    const url = new URL(input, location.href);
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ method, path: url.pathname, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    const canned = o.answers?.[`${method} ${url.pathname}`];
    if (canned) return new Response(JSON.stringify(canned), { status: 200, headers: { "content-type": "application/json" } });
    if (o.slowPeek && url.pathname.endsWith("/peek")) await gate;
    return inner(input, init);
  };
  const pairing = new PairingStore(new MemoryStorage());
  pairing.set({ token: "demo-x", device: { name: "p", fingerprint: "f" }, computer: "studio", pairedAt: "", excluded: [],
    prefs: { needsYou: true, finished: false, hideText: !!o.hideText, commandDone: true, ezJobs: true } });
  const records = o.records ?? [
    { ...agentRecord("t1", "working", { turn: 2 }), labels: { "claude.transcript": "/home/me/.claude/projects/api/t1.jsonl" } }, agentRecord("t7", "working", { turn: 1 }),
    agentRecord("t11", "working", { turn: 1 }), agentRecord("t12", "working", { turn: 1 }),
    agentRecord("t20", "working", { app: "codex" }),
  ];
  const env = makeServices({ vps: { terminals: records } }, { configs: [config("vps", { source: "host" as const, hostComputer: "studio" })], extra: { hostData: true, api: new HostApi(fetchImpl), pairing, hostDataOptions: { stream: { idleMs: 0 } } } });
  await until(() => env.services.machines.get("vps")!.state.status.kind === "connected", "connected");
  const m = await mount(env.services, <><HostWiring /><Top /></>);
  cleanup.push(m.unmount, () => env.services.hostData?.dispose(), () => env.services.machines.dispose());
  await until(() => env.services.hostData!.state.value === "live", "host live", 4000);
  return { ...env, ...m, calls, release, peeks: () => calls.filter((c) => c.path.endsWith("/peek")) };
}
const open = (address: string) => act(() => { openAgentSheet({ machineId: "vps", address }); });
const shown = (root: HTMLElement, sel: string) => $(root, sel)?.textContent ?? "";

describe("agent sheet transcript blocks", () => {
  it("shows every hover-card field for a Claude agent: title, prompt, reply, lineage, status, model, branch, folder, activity, fork", async () => {
    const { root, peeks } = await setup();
    await open("t1");
    await until(() => !!$(root, ".as-prompt"), "peek", 4000);
    expect(shown(root, ".as-title")).toContain("Rate limit the users routes");
    expect(shown(root, ".as-prompt")).toContain("60 requests a minute");
    expect(shown(root, ".as-reply")).toContain("limit.ts");
    expect($(root, ".as-recap")).toBeNull();
    expect($$(root, ".as-lineage")[0]!.textContent).toContain("Forked from");
    expect($$(root, ".as-lineage")[0]!.textContent).toContain("Port the cart totals");
    expect($$(root, ".as-lineage")[1]!.textContent).toContain("2 forks");
    expect($$(root, ".as-fork .as-dot").map((d) => d.classList.contains("on"))).toEqual([true, false, true]);
    expect(shown(root, ".as-pill")).toMatch(/^working/);
    expect(shown(root, ".as-model")).toBe("opus 5.5 · 84k context");
    expect(root.textContent).toContain("mobile-tree");
    expect(root.textContent).toContain("~/code/api");
    expect($(root, ".as-activity")).not.toBeNull();
    expect(byText(root, "button", "Fork chat")).not.toBeNull();
    expect(peeks().map((c) => c.path)).toEqual(["/api/agents/vps/t1/peek"]);
    expect($(root, ".as-why")).toBeNull();
  });

  it("says Reading the transcript… until the peek arrives, and keeps it cached per address and turn", async () => {
    const env = await setup({ slowPeek: true });
    await open("t1");
    expect(shown(env.root, ".as-loading")).toBe("Reading the transcript…");
    await act(() => { env.release(); });
    await until(() => !!$(env.root, ".as-prompt"), "peek", 4000);
    expect($(env.root, ".as-loading")).toBeNull();
    await act(() => { closeAllSheets(); });
    await open("t1");
    expect($(env.root, ".as-prompt")).not.toBeNull();
    expect(env.peeks().length).toBe(1);
  });

  it("reads again when the host reports a new summary of that agent", async () => {
    const env = await setup();
    await open("t1");
    await until(() => !!$(env.root, ".as-prompt"), "peek", 4000);
    const data = env.services.hostData!;
    const cur = data.agents.value["vps/t1"]!;
    await act(() => { data.apply({ type: "agent", seq: data.seq.value + 1, key: "vps/t1", value: { ...cur } }); });
    await until(() => env.peeks().length === 2, "second read", 4000);
  });

  it("folds the last turn under a newer recap; tapping opens it; forks count the hidden ones", async () => {
    const { root } = await setup();
    await open("t7");
    await until(() => !!$(root, ".as-recap"), "peek", 4000);
    expect(shown(root, ".as-recap")).toContain("Porting the cart totals");
    expect($(root, ".as-reply")).toBeNull();
    await click(byText(root, "button", /Last turn/));
    expect(shown(root, ".as-reply")).toContain("cart.total()");
    expect($$(root, ".as-lineage")[0]!.textContent).toContain("4 forks");
    expect(shown(root, ".as-more-forks")).toBe("+3 more");
  });

  it("a prompt bubble expands on tap", async () => {
    const { root } = await setup();
    await open("t1");
    await until(() => !!$(root, ".as-prompt"), "peek", 4000);
    expect($(root, ".as-prompt")!.classList.contains("open")).toBe(false);
    await click($(root, ".as-prompt"));
    expect($(root, ".as-prompt")!.classList.contains("open")).toBe(true);
  });

  it("a running lineage link opens its terminal; a stopped one asks, then resumes through the host", async () => {
    const env = await setup({ answers: { "POST /api/actions/resume": { machine: "vps", terminal: "t99", space: "s9" } } });
    await open("t1");
    await until(() => !!$(env.root, ".as-fork"), "peek", 4000);
    await click(byText(env.root, "button", /Port the cart totals/));
    // The demo host says t7's conversation is available, so a link to a running agent opens that.
    expect(location.hash).toBe("#/c/vps/t7");
    await act(() => { closeAllSheets(); history.replaceState(null, "", "#/"); });
    await open("t1");
    await until(() => !!$(env.root, ".as-fork"), "peek", 4000);
    await click(byText(env.root, "button", /token bucket/));
    expect(shown(env.root, ".sheet")).toContain("Open this chat again?");
    await click(byText(env.root, "button", "Open"));
    await click(byText(env.root, "button", "Resume"));
    await until(() => location.hash === "#/t/vps/t99", "resumed", 4000);
    expect(env.calls.find((c) => c.path === "/api/actions/resume")?.body).toMatchObject({ machine: "vps", id: "b21d44e0-0000" });
  });

  it("Fork chat opens the fork sheet", async () => {
    const { root } = await setup();
    await open("t1");
    await until(() => !!byText(root, "button", "Fork chat"), "peek", 4000);
    await click(byText(root, "button", "Fork chat"));
    expect(shown(root, ".sheet")).toContain("Fork this chat");
  });

  it("a chat with no transcript, and a codex agent, get the reduced sheet with the reason", async () => {
    const { root } = await setup();
    await open("t12");
    await until(() => !!$(root, ".as-why"), "reason", 4000);
    expect(shown(root, ".as-why")).toContain("no transcript");
    expect(byText(root, "button", "Fork chat")).toBeNull();
    await act(() => { closeAllSheets(); });
    await open("t20");
    expect(shown(root, ".as-why")).toContain("only read for Claude chats");
  });

  it("Copy last reply is under More", async () => {
    const { root, clipboard } = await setup();
    await open("t1");
    await until(() => !!$(root, ".as-reply"), "peek", 4000);
    await click(byText(root, "button", "More"));
    await click(byText(root, "button", "Copy last reply"));
    expect(clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("limit.ts"));
  });
});

describe("agent sheet privacy (hide agent text)", () => {
  it("shows no title, prompt, recap or reply text; lineage shows short ids; no Copy last reply", async () => {
    const { root } = await setup({ hideText: true });
    await open("t1");
    await until(() => !!$(root, ".as-lineage"), "peek", 4000);
    const text = root.textContent ?? "";
    for (const w of ["Rate limit the users routes", "60 requests", "limit.ts", "Port the cart totals", "token bucket"]) expect(text).not.toContain(w);
    expect(shown(root, ".as-title")).toContain("claude · api");
    expect($$(root, ".as-fork-label").map((e) => e.textContent)).toEqual(["7f3a9c21", "b21d44e0", "c9e1f007"]);
    await click(byText(root, "button", "More"));
    expect(byText(root, "button", "Copy last reply")).toBeNull();
  });

  it("blanks the recap too", async () => {
    const { root } = await setup({ hideText: true });
    await open("t7");
    await until(() => !!$(root, ".as-lineage"), "peek", 4000);
    expect($(root, ".as-recap")).toBeNull();
    expect(byText(root, "button", /Last turn/)).toBeNull();
  });
});

describe("watching a command", () => {
  it("Notify when its command finishes asks the host and toasts; Stop watching undoes it", async () => {
    const env = await setup();
    await open("t1");
    await click(byText(env.root, "button", "More"));
    await click(byText(env.root, "button", "Notify when its command finishes"));
    await until(() => env.calls.some((c) => c.method === "POST" && c.path === "/api/notify/watch"), "watch", 4000);
    expect(env.calls.find((c) => c.path === "/api/notify/watch")!.body).toMatchObject({ address: "t1", machine: "vps" });
    await until(() => toasts.value.some((t) => t.text === "Watching t1: you'll be told when its command finishes."), "toast");
    // The phone never writes the label itself.
    expect(env.peers.get("vps")!.calls.some((c) => c.method === "terminal.label" && (c.params as any).labels?.["herdr.watch"] !== undefined)).toBe(false);
    await act(() => { closeAllSheets(); });
    await open("t1");
    expect(shown(env.root, ".sheet")).toContain("Watching a command");
    await click(byText(env.root, "button", "More"));
    await click(byText(env.root, "button", "Stop watching"));
    await until(() => env.calls.some((c) => c.method === "DELETE" && c.path === "/api/notify/watch/vps/t1"), "unwatch", 4000);
    await until(() => toasts.value.some((t) => t.text === "Stopped watching t1."), "toast");
  });

  it("is absent without a host, and for a terminal on another machine", async () => {
    const env = makeServices({ vps: { terminals: [agentRecord("t1", "working", { turn: 1 })] } });
    await until(() => env.services.machines.get("vps")!.state.status.kind === "connected", "connected");
    const m = await mount(env.services, <Top />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    await act(() => { openAgentSheet({ machineId: "vps", address: "t1" }); });
    await click(byText(m.root, "button", "More"));
    expect(byText(m.root, "button", "Notify when its command finishes")).toBeNull();
  });

  it("the Terminal header bell follows the host's watches and toggles", async () => {
    const env = await setup();
    const view: ViewFactory = () => ({ write: (_b, drawn) => setTimeout(drawn, 0), reset() {}, fit: () => ({ cols: 60, rows: 20 }), appCursor: false, paste() {}, dispose() {} });
    const t = await mount(env.services, <TerminalScreen machineId="vps" address="t11" back={{ name: "agents" }} createView={view} visibility={env.visibility} />);
    cleanup.push(t.unmount);
    const bell = () => $(t.root, ".watchbtn");
    expect(bell()!.getAttribute("aria-pressed")).toBe("true");
    await click(bell());
    await until(() => env.calls.some((c) => c.method === "DELETE" && c.path === "/api/notify/watch/vps/t11"), "unwatch", 4000);
    await until(() => bell()?.getAttribute("aria-pressed") === "false", "bell off", 4000);
    await until(() => toasts.value.some((x) => x.text === "Stopped watching t11."), "toast");
  });
});
