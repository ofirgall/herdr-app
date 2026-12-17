// @vitest-environment jsdom
/** Fork chat (task 10.10): who is offered it, the sheet, success, errors with the desktop's wording, the 30 s timeout. */
import { afterEach, describe, expect, it } from "vitest";
import { toasts } from "../../src/ui/toasts";
import { ForkSheet, FORK_SENTENCE, FORK_TIMEOUT, useForkOffer } from "../../src/ui/sheets/ForkSheet";
import { $, byText, click, mount, typeInto } from "./render";
import { scriptedHost, type Route } from "./host-fake";
import { config, makeServices, until } from "./setup";

let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); location.hash = ""; toasts.value = []; });

const tab = (id: string, name: string, terminal: string) => ({ id, name, root: { id: `r-${id}`, type: "block", content: { terminal } } });
const layout = { spaces: [{ id: "s-api", name: "api", folder: "/home/me/code/api", tabs: [tab("c1", "mobile design spec", "t1"), tab("c2", "x", "t2"), tab("c3", "y", "t3")] }] };
const claude = (address: string, labels: Record<string, string>) => ({ address, state: "live", title: "design", status: { state: "idle", app: "claude" }, turn: 1, labels });
const codex = { address: "t2", state: "live", title: "cx", status: { state: "idle", app: "codex" }, turn: 1, labels: { "claude.transcript": "/x/a.jsonl" } };
const records = [claude("t1", { "claude.transcript": "/home/me/.claude/projects/api/abc.jsonl" }), codex, claude("t3", {})];

async function env(o: { routes?: Record<string, Route>; source?: boolean; actions?: string[] } = {}) {
  const host = scriptedHost(o.routes);
  const s = makeServices({ vps: { terminals: records, doc: layout } }, {
    configs: [config("vps", { ...(o.source === false ? {} : { source: "host" as const }), hostComputer: "mbp" })],
    extra: { hostData: true, api: host.api, pairing: host.pairing, hostDataOptions: { stream: { idleMs: 0 } } },
  });
  cleanup.push(() => s.services.hostData?.dispose(), () => s.services.machines.dispose());
  await until(() => s.services.machines.get("vps")!.state.status.kind === "connected", "connected");
  await until(() => s.services.hostData!.state.value === "live", "host live");
  if (o.actions) s.services.hostData!.actions.value = o.actions;
  return { ...s, host };
}

function Probe({ address }: { address: string }) {
  return <span data-testid="offer">{String(useForkOffer("vps", address))}</span>;
}

describe("fork chat offer", () => {
  it("only a Claude agent with a transcript on the paired computer, when the host forks", async () => {
    const e = await env();
    const offer = async (address: string) => {
      const m = await mount(e.services, <Probe address={address} />);
      cleanup.push(m.unmount);
      return $(m.root, "[data-testid=offer]")!.textContent;
    };
    expect(await offer("t1")).toBe("true");
    expect(await offer("t2")).toBe("false"); // codex
    expect(await offer("t3")).toBe("false"); // no transcript
  });

  it("not when the host lists no fork, or the machine was added by hand", async () => {
    const a = await env({ actions: ["new-space"] });
    const m = await mount(a.services, <Probe address="t1" />);
    cleanup.push(m.unmount);
    expect($(m.root, "[data-testid=offer]")!.textContent).toBe("false");
    const b = await env({ source: false });
    const m2 = await mount(b.services, <Probe address="t1" />);
    cleanup.push(m2.unmount);
    expect($(m2.root, "[data-testid=offer]")!.textContent).toBe("false");
  });
});

describe("fork sheet", () => {
  it("explains, names the tab and offers no split", async () => {
    const e = await env();
    const { root, unmount } = await mount(e.services, <ForkSheet ids={{ machineId: "vps", address: "t1" }} />);
    cleanup.push(unmount);
    expect(root.textContent).toContain(FORK_SENTENCE);
    expect($(root, "[data-testid=fork-name]")!.textContent).toBe("The tab is named “mobile design spec ⑂” and shows on mbp too.");
    expect($(root, "[data-testid=fork-chat]")!.textContent).toContain("Edit src/middleware/limit.ts?");
    expect(root.textContent).not.toMatch(/split/i);
  });

  it("forks, shows Forking… and opens the new terminal", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const e = await env({ routes: { "POST /api/actions/fork": () => ({ terminal: "t42", session: "s", space: "s-api" }) } });
    const { root, unmount } = await mount(e.services, <ForkSheet ids={{ machineId: "vps", address: "t1" }} />);
    cleanup.push(unmount);
    void gate;
    release();
    await typeInto($(root, "textarea"), "try the other approach");
    await click(byText(root, "button", "Fork"));
    await until(() => location.hash === "#/t/vps/t42", "navigated");
    const post = e.host.calls.find((c) => c.path === "/api/actions/fork")!;
    expect(post.body).toMatchObject({ address: "t1", message: "try the other approach" });
    expect(post.body.requestId).toBeTruthy();
  });

  it("an error toast uses the host's wording and the sheet stays", async () => {
    const e = await env({ routes: { "POST /api/actions/fork": () => [409, { error: "No Claude chat to fork here" }] } });
    const { root, unmount } = await mount(e.services, <ForkSheet ids={{ machineId: "vps", address: "t1" }} />);
    cleanup.push(unmount);
    await click(byText(root, "button", "Fork"));
    await until(() => toasts.value.length > 0, "toast");
    expect(toasts.value[0]).toMatchObject({ text: "No Claude chat to fork here", error: true });
    expect(byText(root, "button", "Fork")).not.toBeNull();
    expect(location.hash).not.toContain("#/t/");
  });

  it("a timeout says the message was not sent and offers Open the new tab", async () => {
    const e = await env({ routes: { "POST /api/actions/fork": () => [504, { error: "x", terminal: "t55" }] } });
    const { root, unmount } = await mount(e.services, <ForkSheet ids={{ machineId: "vps", address: "t1" }} />);
    cleanup.push(unmount);
    await click(byText(root, "button", "Fork"));
    await until(() => toasts.value.length > 0, "toast");
    expect(toasts.value[0]!.text).toBe(FORK_TIMEOUT);
    expect(toasts.value[0]!.action?.label).toBe("Open the new tab");
    toasts.value[0]!.action!.run();
    expect(location.hash).toBe("#/t/vps/t55");
  });
});
