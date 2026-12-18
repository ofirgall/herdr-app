/** The Chats tab: the shared model's cards drawn on the phone from a fake core's terminals, document and fr list. */
// @vitest-environment jsdom
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { App } from "../../src/ui/App";
import { parseRoute } from "../../src/ui/route";
import { chatsUi } from "../../src/ui/use-chats";
import { agentRecord, config, makeServices, until } from "./setup";

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); history.replaceState(null, "", "#/"); chatsUi.value = { days: 14, more: {} }; });
const $ = (r: ParentNode, s: string) => r.querySelector(s) as HTMLElement | null;
const $$ = (r: ParentNode, s: string) => [...r.querySelectorAll(s)] as HTMLElement[];

const ses = (agent: string, id: string) => ({ session: { agent, id } });
const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();
const fr = (id: string, title: string, dir: string, minAgo: number, agent = "claude") => ({ id, agent, title, directory: dir, timestamp: iso(minAgo), message_count: 4, account: "", resume_command: [agent, "--resume", id] });

async function mount(machines: Parameters<typeof makeServices>[0], prep?: (s: ReturnType<typeof makeServices>) => void) {
  history.replaceState(null, "", "#/");
  const s = makeServices(machines, { configs: Object.keys(machines).map((id) => config(id)) });
  prep?.(s);
  const root = document.createElement("div");
  document.body.append(root);
  await act(() => { render(<App services={s.services} createView={() => { throw new Error("no terminal"); }} />, root); });
  cleanup.push(() => act(() => { render(null, root); root.remove(); }), () => s.services.machines.dispose());
  return { ...s, root };
}

describe("Chats tab", () => {
  const terminals = [
    { ...agentRecord("t1", "blocked", { cwd: "/w/app" }), ...ses("claude", "a") },
    { ...agentRecord("t2", "working", { cwd: "/w/app" }), ...ses("claude", "b") },
    { ...agentRecord("t3", "idle", { cwd: "/w/other" }), ...ses("codex", "z") },
  ];
  const doc = { v: 1, chats: { "claude:b": { pinned: 5 }, "claude:old": { archived: 9 } } };

  it("draws the model's cards: Pinned, a repo card with its closed chats hollow and nested forks, Archived folded; numbers on running rows", async () => {
    chatsUi.value = { days: 14, more: new Proxy({} as Record<string, number>, { get: () => 999 }) }; // closed chats start behind "Show more"
    const e = await mount({ vps: { terminals, doc: undefined, setup: (p) => p.on("doc.get", (q: any) => ({ value: q.name === "herdr.conversations" ? doc : null, version: 1 })) } }, ({ services }) => {
      services.chats.patch("vps", { recent: { days: 14, at: Date.now(), repos: { "/w/app": "/w/app/.git" }, lineage: "kid\ta\t1\t\t\n", sessions: [
        fr("a", "limits", "/w/app", 3), fr("b", "audit", "/w/app", 4), fr("kid", "fork of a", "/w/app", 60), fr("c", "closed one", "/w/app", 120), fr("old", "archived one", "/w/app", 300),
      ] as any } });
    });
    await until(() => $$(e.root, "[data-testid=chat-card]").length >= 3, "cards");
    const cards = $$(e.root, "[data-testid=chat-card]");
    expect(cards.map((c) => [$(c, ".sname")!.textContent, $(c, ".ktag")!.textContent])).toEqual([["Pinned", "pins"], ["other", "repo"], ["app", "repo"], ["Archived", "archived"]]);
    const pinned = cards[0]!;
    expect($$(pinned, ".crow .name").map((n) => n.textContent)).toEqual(["audit"]);
    const app = cards[2]!;
    expect($$(app, ".crow .name").map((n) => n.textContent)).toEqual(["limits", "fork of a", "closed one"]);
    // the fork hangs under its parent; the closed ones are hollow and have no number
    expect($$(app, ".crow").map((r) => r.className.match(/depth-(\d)/)![1])).toEqual(["0", "1", "0"]);
    expect($$(app, ".crow.closed .mark.closed")).toHaveLength(2);
    expect($$(e.root, ".crow .num").map((n) => n.textContent)).toEqual(["1", "2", "3"]);
    // Archived is folded: header only, with its count
    expect($(cards.at(-1)!, ".crows")).toBeNull();
    expect($(cards.at(-1)!, ".l2")!.textContent).toContain("1 closed");
  });

  it("a card header toggles its fold on this phone; a minimized group opens through the model's expanded", async () => {
    const e = await mount({ vps: { terminals, setup: (p) => p.on("doc.get", (q: any) => ({ value: q.name === "herdr.conversations" ? { v: 1, groups: [{ id: "repo:/w/other", name: "other", minimized: true }] } : null, version: 1 })) } });
    await until(() => $$(e.root, "[data-testid=chat-card]").length >= 2, "cards");
    const other = () => $$(e.root, "[data-testid=chat-card]").find((c) => $(c, ".sname")!.textContent === "other")!;
    await until(() => !$(other(), ".crows"), "minimized group folded");
    await act(() => { $(other(), "[data-testid=card-head]")!.click(); });
    expect($(other(), ".crows")).not.toBeNull();
    const app = () => $$(e.root, "[data-testid=chat-card]").find((c) => $(c, ".sname")!.textContent === "app")!;
    expect($(app(), ".crows")).not.toBeNull();
    await act(() => { $(app(), "[data-testid=card-head]")!.click(); });
    expect($(app(), ".crows")).toBeNull();
    expect(JSON.parse(e.store.getPref("chats.folds")!).folded).toHaveLength(1);
  });

  it("shows an offline machine's last list greyed with the offline mark and no numbers", async () => {
    const e = await mount({ vps: { terminals } });
    await until(() => $$(e.root, "[data-testid=chat-card]").length > 0, "cards");
    expect($$(e.root, ".crow .num").length).toBe(3);
    await act(() => { e.peers.get("vps")!.transport.drop("gone"); });
    await until(() => !!$(e.root, ".ccard.offline"), "offline");
    expect($$(e.root, ".crow .num")).toHaveLength(0);
    expect($(e.root, ".ccard .ktag.offline")!.textContent).toBe("offline");
  });

  it("closed chats start behind Show N more; each click reveals ten more, newest first, and a repo with none running has no card", async () => {
    const many = Array.from({ length: 25 }, (_, i) => fr(`s${i}`, `chat ${i}`, "/w/big", 10 + i));
    const e = await mount({ vps: { terminals: [{ ...agentRecord("t9", "idle", { cwd: "/w/big" }), ...ses("claude", "live") }] } }, ({ services }) => {
      services.chats.patch("vps", { recent: { days: 14, at: Date.now(), repos: {}, lineage: "", sessions: [...many, fr("live", "running one", "/w/big", 1), fr("idle", "idle repo chat", "/w/idle", 2)] as any } });
    });
    await until(() => !!$(e.root, "[data-testid=show-more]"), "more row");
    expect($$(e.root, ".crow").map((r) => r.textContent).join()).not.toContain("chat 0");
    expect($$(e.root, ".crow")).toHaveLength(1); // the running chat only
    expect($(e.root, "[data-testid=show-more]")!.textContent).toContain("Show 10 more (25 older)");
    expect($$(e.root, "[data-testid=chat-card] .sname").map((n) => n.textContent)).toEqual(["big"]); // /w/idle has no running chat
    await act(() => { $(e.root, "[data-testid=show-more]")!.click(); });
    expect($$(e.root, ".crow")).toHaveLength(11);
    expect($(e.root, "[data-testid=show-more]")!.textContent).toContain("Show 10 more (15 older)");
    await act(() => { $(e.root, "[data-testid=show-more]")!.click(); });
    expect($$(e.root, ".crow")).toHaveLength(21);
  });

  it("Show less hides the revealed closed chats again (back to the running ones and Show N more); no row while none is revealed", async () => {
    const many = Array.from({ length: 25 }, (_, i) => fr(`s${i}`, `chat ${i}`, "/w/big", 10 + i));
    const e = await mount({ vps: { terminals: [{ ...agentRecord("t9", "idle", { cwd: "/w/big" }), ...ses("claude", "live") }] } }, ({ services }) => {
      services.chats.patch("vps", { recent: { days: 14, at: Date.now(), repos: {}, lineage: "", sessions: [...many, fr("live", "running one", "/w/big", 1)] as any } });
    });
    await until(() => !!$(e.root, "[data-testid=show-more]"), "more row");
    expect($(e.root, "[data-testid=show-less]")).toBeNull();
    await act(() => { $(e.root, "[data-testid=show-more]")!.click(); });
    await act(() => { $(e.root, "[data-testid=show-more]")!.click(); });
    expect($$(e.root, ".crow")).toHaveLength(21);
    expect($(e.root, "[data-testid=show-less]")!.textContent).toBe("Show less");
    await act(() => { $(e.root, "[data-testid=show-less]")!.click(); });
    expect(chatsUi.value.more[$(e.root, "[data-testid=chat-card]")!.getAttribute("data-key")!]).toBe(0);
    expect($$(e.root, ".crow")).toHaveLength(1);
    expect($(e.root, "[data-testid=show-less]")).toBeNull();
    expect($(e.root, "[data-testid=show-more]")!.textContent).toContain("Show 10 more (25 older)");
  });

  it("a repo card has a search button that opens Past chats scoped to the card's repo", async () => {
    const e = await mount({ vps: { terminals: [{ ...agentRecord("t9", "idle", { cwd: "/w/big" }), ...ses("claude", "live") }] } }, ({ services }) => {
      services.chats.patch("vps", { recent: { days: 14, at: Date.now(), repos: { "/w/big": "/w/big/.git" }, lineage: "", sessions: [fr("live", "running one", "/w/big", 1)] as any } });
    });
    await until(() => !!$(e.root, "[data-testid=card-search]"), "search button");
    await act(() => { $(e.root, "[data-testid=card-search]")!.click(); });
    const r = parseRoute(location.hash);
    expect(r).toEqual({ name: "search", chats: true, scope: { machine: "vps", repos: ["/w/big"], names: ["big"] } });
  });
});
