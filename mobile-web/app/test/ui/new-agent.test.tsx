// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { NewAgentScreen } from "../../src/ui/screens/NewAgent";
import { $, $$, byText, click, mount, typeInto } from "./render";
import { layoutDoc, makeServices, until } from "./setup";

let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); location.hash = ""; });

async function screen(run: (params: any) => unknown) {
  const env = makeServices({ vps: { doc: layoutDoc, setup: (peer) => peer.on("terminal.run", run) } });
  await until(() => env.services.machines.get("vps")!.state.status.kind === "connected", "connected");
  env.store.rememberFolder("vps", "/home/me/code/web");
  env.store.rememberFolder("vps", "/home/me/code/api");
  const check = vi.fn(async () => ["claude", "pi"]);
  const m = await mount(env.services, <NewAgentScreen check={check} />);
  cleanup.push(m.unmount, () => env.services.machines.dispose());
  await until(() => !!byText(m.root, ".agent-opt", /codex/)?.hasAttribute("disabled"), "check done");
  return { ...env, ...m, peer: env.peers.get("vps")! };
}

const field = (root: HTMLElement, label: string) => $$(root, ".field").find((f) => f.querySelector("span")?.textContent?.startsWith(label))!.querySelector("input, select, textarea") as HTMLInputElement;

describe("new agent", () => {
  it("defaults to the first space and its folder, offers recents, and marks missing agents", async () => {
    const { root } = await screen(() => ({ address: "t9" }));
    expect(field(root, "Space").value).toBe("s-api");
    expect(field(root, "Folder").value).toBe("/home/me/code/api");
    expect($$(root, ".chips .chip").map((c) => c.textContent)).toEqual(["/home/me/code/api", "/home/me/code/web"]);
    const codex = byText(root, ".agent-opt", /codex/)!;
    expect(codex.hasAttribute("disabled")).toBe(true);
    expect(codex.textContent).toContain("not installed");
    // Picking another space takes its folder.
    const space = field(root, "Space") as unknown as HTMLSelectElement;
    await act(() => {
      space.value = "s-web";
      space.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await until(() => field(root, "Folder").value === "/home/me/code/web", "space folder");
  });

  it("starts with herdr.seen=0 and herdr.space, remembers the folder, and opens the terminal", async () => {
    const run = vi.fn((_params: any) => ({ address: "t9" }));
    const { root, store } = await screen(run);
    await typeInto(field(root, "First prompt"), "add a health check");
    await click(byText(root, "button", "Start agent"));
    await until(() => location.hash === "#/t/vps/t9", "navigated");
    const params = run.mock.calls[0][0];
    expect(params.labels).toEqual({ "herdr.seen": "0", "herdr.space": "s-api" });
    expect(params.labels["herdr.tab"]).toBeUndefined();
    expect(params.cwd).toBe("/home/me/code/api");
    expect(params.keep).toBe(true);
    expect(params.argv.slice(4)).toEqual(["claude", "add a health check"]);
    expect(params.size.cols).toBeGreaterThan(0);
    expect(store.recentFolders("vps")[0]).toBe("/home/me/code/api");
  });

  it("on error stays, keeps the fields and shows the core's message", async () => {
    const run = vi.fn(() => { throw Object.assign(new Error("x"), { rpc: { message: "no such directory: /nope", data: { kind: "bad_cwd" } } }); });
    const { root, store } = await screen(run);
    await typeInto(field(root, "Folder"), "/nope");
    await click(byText(root, ".agent-opt", /^pi/));
    await typeInto(field(root, "First prompt"), "hello");
    await click(byText(root, "button", "Start agent"));
    await until(() => !!$(root, ".error[role=alert]"), "error");
    expect($(root, ".error[role=alert]")?.textContent).toContain("no such directory: /nope");
    expect(field(root, "Folder").value).toBe("/nope");
    expect(field(root, "First prompt").value).toBe("hello");
    expect(byText(root, ".agent-opt", /^pi/)?.getAttribute("aria-checked")).toBe("true");
    expect(location.hash).not.toContain("#/t/");
    expect(store.recentFolders("vps")).not.toContain("/nope");
  });
});
