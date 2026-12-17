// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { HostKeyChangedError, HostKeyRejectedError, KeyNotAuthorizedError, RelayError } from "../../src/ssh/ssh";
import type { OpenFn } from "../../src/ui/services";
import { AddMachineScreen } from "../../src/ui/screens/AddMachine";
import { MachinesScreen } from "../../src/ui/screens/Machines";
import { $, $$, byText, click, mount, typeInto } from "./render";
import { config, fakeKey, makeServices, MemoryStorage, until } from "./setup";
import { FakePeer, FakeTransport, goodHello } from "../core/helpers";

let cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0)) await f(); location.hash = ""; });

/** An SSH opener for Add machine: `behavior` decides per call. */
function opener(behavior: (opts: { onHostKey(fp: string): Promise<boolean> }) => unknown) {
  return vi.fn<OpenFn>(async (_m, _k, opts) => {
    await behavior(opts);
    const transport = new FakeTransport();
    const peer = new FakePeer(transport, goodHello({ version: "0.1.13" }));
    void peer;
    return { transport, hostKeyFingerprint: "SHA256:presented" };
  });
}

async function addScreen(open: OpenFn) {
  const env = makeServices({}, { open, storage: new MemoryStorage() });
  const m = await mount(env.services, <AddMachineScreen />);
  cleanup.push(m.unmount, () => env.services.machines.dispose());
  await until(() => $(m.root, "[data-testid=public-key]")?.textContent === fakeKey.publicKeyLine, "key shown");
  const input = (label: string) => $$(m.root, ".field").find((f) => f.querySelector("span")?.textContent === label)!.querySelector("input")!;
  await typeInto(input("Name"), "vps");
  await typeInto(input("Host"), "vps.example.net");
  await typeInto(input("User"), "me");
  await typeInto(input("Relay URL"), "wss://relay.example.net");
  return { ...env, ...m };
}

const sheet = () => document.querySelector(".sheet") as HTMLElement | null;

describe("add machine", () => {
  it("shows the phone's key with a copy button", async () => {
    const { root, clipboard } = await addScreen(opener(() => "ok"));
    expect(root.textContent).toContain("KEY ON THIS PHONE");
    expect(root.textContent).toContain("The private key never leaves this phone.");
    await click(byText(root, "button", "Copy public key"));
    expect(clipboard.writeText).toHaveBeenCalledWith(fakeKey.publicKeyLine);
  });

  it("asks to trust a first-seen host key, then saves it pinned and goes to Machines", async () => {
    const open = opener(async (opts) => { if (!(await opts.onHostKey("SHA256:presented"))) throw new HostKeyRejectedError("SHA256:presented"); return "ok"; });
    const { root, store } = await addScreen(open);
    await click(byText(root, "button", "Test and save"));
    await until(() => !!sheet(), "host key sheet");
    expect(sheet()!.textContent).toContain("SHA256:presented");
    await click(byText(sheet()!, "button", "Trust"));
    await until(() => store.list().length === 1, "saved");
    expect(store.list()[0]).toMatchObject({ name: "vps", host: "vps.example.net", user: "me", port: 22, hostKeyFingerprint: "SHA256:presented" });
    expect(location.hash).toBe("#/machines");
  });

  it("Cancel on the host key saves nothing", async () => {
    const open = opener(async (opts) => { if (!(await opts.onHostKey("SHA256:presented"))) throw new HostKeyRejectedError("SHA256:presented"); return "ok"; });
    const { root, store } = await addScreen(open);
    await click(byText(root, "button", "Test and save"));
    await until(() => !!sheet(), "host key sheet");
    await click(byText(sheet()!, "button", "Cancel"));
    await until(() => !!$(root, ".error"), "message");
    expect($(root, ".error")!.textContent).toContain("didn't trust the host key");
    expect(store.list()).toEqual([]);
  });

  it("says the key is not authorized and offers to copy it again", async () => {
    const open = opener(() => { throw new KeyNotAuthorizedError(); });
    const { root, store, clipboard } = await addScreen(open);
    await click(byText(root, "button", "Test and save"));
    await until(() => !!$(root, ".error"), "message");
    expect($(root, ".error")!.textContent).toContain("not in ~/.ssh/authorized_keys");
    await click(byText(root, "button", "Copy public key again"));
    expect(clipboard.writeText).toHaveBeenCalledWith(fakeKey.publicKeyLine);
    expect(store.list()).toEqual([]);
  });

  it("on another failure shows it and offers Save anyway", async () => {
    const open = opener(() => { throw new RelayError("timed out connecting"); });
    const { root, store } = await addScreen(open);
    await click(byText(root, "button", "Test and save"));
    await until(() => !!$(root, ".error"), "message");
    expect($(root, ".error")!.textContent).toContain("timed out connecting");
    await click(byText(root, "button", "Save anyway"));
    expect(store.list()).toHaveLength(1);
    expect(store.list()[0].hostKeyFingerprint).toBeUndefined();
  });
});

describe("machines", () => {
  it("shows connected machines with the core version", async () => {
    const env = makeServices({ vps: {} });
    await until(() => env.services.machines.get("vps")!.state.status.kind === "connected", "connected");
    const m = await mount(env.services, <MachinesScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    expect($(m.root, ".machine .status")?.textContent).toBe("Connected · core v0.1.12");
    expect($(m.root, ".machine .detail")?.textContent).toBe("me@vps.example");
  });

  it("a changed host key blocks the machine, shows both fingerprints and offers no accept", async () => {
    const open: OpenFn = async (machine) => { throw new HostKeyChangedError(machine.hostKeyFingerprint!, "SHA256:attacker"); };
    const env = makeServices({}, { open, configs: [config("box", { hostKeyFingerprint: "SHA256:trusted" })] });
    await until(() => env.services.machines.get("box")!.state.status.kind === "error", "failed");
    const m = await mount(env.services, <MachinesScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    const card = $(m.root, ".hostkey-card")!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("SHA256:trusted");
    expect(card.textContent).toContain("SHA256:attacker");
    const buttons = $$(m.root, "button").map((b) => b.textContent);
    expect(buttons).toEqual(["Forget machine"]);
    expect($$(document.body, "button").some((b) => /trust|accept/i.test(b.textContent ?? ""))).toBe(false);
    // Forget is the way out, after a confirm.
    await click(byText(m.root, "button", "Forget machine"));
    await click(byText(document.body, ".sheet button", "Forget"));
    expect(env.store.list()).toEqual([]);
  });

  it("an unreachable machine shows Retry; key not authorized says so", async () => {
    let attempts = 0;
    const open: OpenFn = async (machine) => {
      attempts++;
      if (machine.id === "lab") throw new RelayError("timed out connecting");
      throw new KeyNotAuthorizedError();
    };
    const env = makeServices({}, { open, configs: [config("lab"), config("nokey")] });
    await until(() => env.services.machines.list().every((s) => s.state.status.kind !== "connecting"), "failed");
    const m = await mount(env.services, <MachinesScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    const [lab, nokey] = $$(m.root, ".machine");
    expect(lab.querySelector(".status")?.textContent).toBe("Unreachable");
    const before = attempts;
    await act(() => byText(lab, "button", "Retry")!.click());
    await until(() => attempts > before, "retried");
    expect(nokey.querySelector(".status")?.textContent).toBe("Key not authorized");
    expect(byText(nokey, "button", "Copy public key")).not.toBeNull();
  });
});

describe("machine counts", () => {
  it("shows spaces, agents and blocked, omitting blocked at zero", async () => {
    const doc = { spaces: [
      { id: "s1", name: "api", folder: "/a", tabs: [] }, { id: "s2", name: "web", folder: "/w", tabs: [] },
    ] };
    const rec = (a: string, st: string) => ({ address: a, state: "live", title: "", status: { state: st, app: "claude" }, turn: 1, cwd: "/a", labels: {} });
    const env = makeServices({
      mbp: { terminals: [rec("t1", "blocked"), rec("t2", "working")], doc },
      nas: { terminals: [rec("t1", "working")] },
    });
    await until(() => env.services.machines.list().every((x) => x.state.status.kind === "connected" && x.state.epoch > 0), "connected");
    await until(() => env.services.machines.get("mbp")!.state.layout.spaces.length === 2, "layout");
    const m = await mount(env.services, <MachinesScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    const counts = (name: string) => $(m.root, `[aria-label=${name}] .counts`)?.textContent;
    await until(() => !!counts("mbp") && counts("mbp") === "2 spaces · 2 agents · 1 blocked", `counts ${counts("mbp")}`);
    expect(counts("nas")).toBe("0 spaces · 1 agent");
  });

  it("has a back button instead of a tab bar", async () => {
    const env = makeServices({ lab: {} });
    const m = await mount(env.services, <MachinesScreen />);
    cleanup.push(m.unmount, () => env.services.machines.dispose());
    expect($(m.root, ".back")!.getAttribute("href")).toBe("#/");
    expect($(m.root, ".with-tabs")).toBeNull();
  });
});
