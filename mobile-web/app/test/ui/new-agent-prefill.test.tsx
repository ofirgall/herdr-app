// @vitest-environment jsdom
/** New agent prefilled from `#/new?machine=&space=` (task 9.1): nothing starts until Start agent; the host path and the direct one. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { NewAgentScreen, newAgentHref } from "../../src/ui/screens/NewAgent";
import { $$, byText, click, mount } from "./render";
import { scriptedHost, type Route } from "./host-fake";
import { config, layoutDoc, makeServices, until } from "./setup";

let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); location.hash = ""; });

const field = (root: HTMLElement, label: string) => $$(root, ".field").find((f) => f.querySelector("span")?.textContent?.startsWith(label))!.querySelector("input, select, textarea") as HTMLInputElement;
const layoutWithTerminal = { spaces: layoutDoc.spaces.map((s) => (s.id === "s-web" ? { ...s, tabs: [{ id: "c9", name: "x", root: { id: "p9", type: "block", content: { terminal: "t5" } } }] } : s)) };

async function screen(o: { hash: string; routes?: Record<string, Route>; host?: boolean }) {
  location.hash = o.hash;
  const run = vi.fn((_p: any) => ({ address: "t9" }));
  const host = scriptedHost(o.routes);
  const env = makeServices({ vps: { doc: layoutWithTerminal, setup: (peer) => peer.on("terminal.run", run) } }, {
    configs: [config("vps", { source: "host", hostComputer: "mbp" })],
    extra: o.host === false ? {} : { hostData: true, api: host.api, pairing: host.pairing, hostDataOptions: { stream: { idleMs: 0 } } },
  });
  cleanup.push(() => env.services.hostData?.dispose(), () => env.services.machines.dispose());
  await until(() => env.services.machines.get("vps")!.state.status.kind === "connected", "connected");
  if (o.host !== false) await until(() => env.services.hostData!.state.value === "live", "host live");
  const check = vi.fn(async () => ["claude", "pi"]);
  const m = await mount(env.services, <NewAgentScreen check={check} />);
  cleanup.push(m.unmount);
  await until(() => !!byText(m.root, ".agent-opt", /codex/)?.hasAttribute("disabled"), "check done");
  return { ...env, ...m, run, calls: host.calls };
}

describe("new agent prefill", () => {
  it("the link carries the machine and the space", () => {
    expect(newAgentHref("vps>nas", "nas/s 1")).toBe("#/new?machine=vps%3Enas&space=nas%2Fs%201");
  });

  it("preselects the space and its folder, and starts nothing without Start agent", async () => {
    const { root, run, calls } = await screen({ hash: newAgentHref("vps", "s-web"), host: false });
    expect(field(root, "Space").value).toBe("s-web");
    expect(field(root, "Folder").value).toBe("/home/me/code/web");
    expect(run).not.toHaveBeenCalled();
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("with a host: the computer's default tile is chosen and Start agent asks the host, then opens the terminal", async () => {
    const routes: Record<string, Route> = {
      "GET /api/new-space/options": () => ({ tiles: [{ key: "default", name: "AI", tag: "default", takesTask: false }, { key: "terminal", name: "Terminal" }, { key: "claude", name: "Claude" }], cards: [], suggestedBranch: "wip-1", ez: true }),
      "POST /api/actions/agent": () => ({ terminal: "t77", space: "s-web" }),
    };
    const { root, run, calls } = await screen({ hash: newAgentHref("vps", "s-web"), routes });
    await until(() => byText(root, ".agent-opt", /AI/)?.getAttribute("aria-checked") === "true", "default tile chosen");
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    await click(byText(root, "button", "Start agent"));
    await until(() => location.hash === "#/t/vps/t77", "navigated");
    const post = calls.find((c) => c.path === "/api/actions/agent")!;
    expect(post.body).toMatchObject({ address: "t5", tile: "default" });
    expect(post.body.requestId).toBeTruthy();
    expect(run).not.toHaveBeenCalled();
  });

  it("a host refusal shows its message and starts nothing", async () => {
    const routes: Record<string, Route> = { "POST /api/actions/agent": () => [409, { error: "That terminal is not in a space yet." }] };
    const { root } = await screen({ hash: newAgentHref("vps", "s-web"), routes });
    await click(byText(root, "button", "Start agent"));
    await until(() => !!root.querySelector(".error[role=alert]"), "error");
    expect(root.querySelector(".error[role=alert]")!.textContent).toContain("not in a space yet");
    expect(location.hash).not.toContain("#/t/");
  });

  it("a changed folder, or a space with no terminal, starts directly through the core", async () => {
    const { root, run, calls } = await screen({ hash: newAgentHref("vps", "s-api"), routes: { "POST /api/actions/agent": () => [500, { error: "should not be called" }] } });
    const folder = field(root, "Folder");
    await act2(() => { folder.value = "/home/me/code/other"; folder.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(byText(root, "button", "Start agent"));
    await until(() => location.hash === "#/t/vps/t9", "navigated");
    expect(run).toHaveBeenCalledTimes(1);
    expect(calls.find((c) => c.path === "/api/actions/agent")).toBeUndefined();
  });
});

import { act } from "preact/test-utils";
const act2 = (f: () => void) => act(() => { f(); });
