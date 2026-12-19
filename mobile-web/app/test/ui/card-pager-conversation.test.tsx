// @vitest-environment jsdom
/** The card pager on the conversation screen (fake embed): arrows and a header swipe open the same kind of screen. */
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../src/ui/conversation-embed", () => ({
  loadEmbed: async () => ({ mountConversation: () => Object.assign(() => {}, { unmount() {}, openAsk: () => false }) }),
}));

import { App } from "../../src/ui/App";
import { agentRecord, config, makeServices, until } from "./setup";
import { recordingHost, summary, withAgents } from "./conv-host";

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: any) => clearTimeout(id);
});
const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); history.replaceState(null, "", "#/"); });
const $ = (r: ParentNode, s: string) => r.querySelector(s) as HTMLElement | null;
const ev = (type: string, x: number) => Object.assign(new Event(type, { bubbles: true }), { clientX: x, clientY: 100, pointerId: 1, isPrimary: true, button: 0 });

async function open(addresses: string[], at: string) {
  history.replaceState(null, "", `#/c/vps/${at}`);
  const host = recordingHost();
  const terminals = addresses.map((a) => ({ ...agentRecord(a, "idle", { cwd: "/w/app" }), session: { agent: "claude", id: `s-${a}` } }));
  const env = makeServices({ vps: { terminals } }, { configs: [config("vps")], extra: { api: host.api, pairing: host.pairing } });
  await until(() => env.services.machines.list().every((s) => s.state.status.kind === "connected"), "connected");
  const { services } = withAgents(env.services, Object.fromEntries(addresses.map((a) => [`vps/${a}`, summary({ conversation: { available: true } })])));
  const root = document.createElement("div");
  document.body.append(root);
  const view = () => ({ write: (_b: unknown, drawn: () => void) => setTimeout(drawn, 0), reset() {}, fit: () => ({ cols: 60, rows: 20 }), appCursor: false, paste() {}, dispose() {} });
  await act(() => { render(<App services={services} createView={view as never} />, root); });
  cleanup.push(() => act(() => { render(null, root); root.remove(); }), () => env.services.machines.dispose());
  return root;
}

describe("card pager on the conversation screen", () => {
  it("arrows and a header swipe step the card's running chats on conversation routes, wrapping", async () => {
    const root = await open(["t1", "t2", "t3"], "t1");
    await until(() => !!$(root, "[data-testid=card-pager]"), "pager");
    expect($(root, "[data-testid=pager-pos]")!.textContent).toBe("1 of 3");
    await act(() => { $(root, "[data-testid=pager-prev]")!.click(); });
    expect(location.hash).toBe("#/c/vps/t3");
    await until(() => $(root, "[data-testid=pager-pos]")?.textContent === "3 of 3", "now 3");
    const bar = () => $(root, ".conv-bar")!;
    await act(() => { bar().dispatchEvent(ev("pointerdown", 250)); bar().dispatchEvent(ev("pointermove", 200)); bar().dispatchEvent(ev("pointermove", 100)); bar().dispatchEvent(ev("pointerup", 100)); });
    expect(location.hash).toBe("#/c/vps/t1");
  });

  it("shows no pager with one running chat", async () => {
    const root = await open(["t1"], "t1");
    await until(() => !!$(root, ".conv-bar"), "bar");
    expect($(root, "[data-testid=card-pager]")).toBeNull();
  });
});
