// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "preact/test-utils";
import { demoHostFetch } from "../../src/demo/host";
import { HostApi } from "../../src/host/api";
import { PairingStore } from "../../src/host/pairing";
import { HostBanner } from "../../src/ui/components";
import { activity } from "../../src/ui/rows/activity";
import { gitSource, treeHost } from "../../src/ui/git";
import { HostWiring } from "../../src/ui/host-wiring";
import { agentRecord, makeServices, MemoryStorage, until } from "./setup";
import { $, mount } from "./render";

const api = (o: { dataDown?: boolean; noHost?: boolean } = {}) => new HostApi(demoHostFetch({ machines: () => [], excluded: () => [], ...o }));
const pairing = () => {
  const p = new PairingStore(new MemoryStorage());
  p.set({ token: "demo-x", device: { name: "p", fingerprint: "f" }, computer: "studio", pairedAt: "", excluded: [] });
  return p;
};
const reset = () => { gitSource.value = undefined; treeHost.value = undefined; activity.value = new Map(); };
afterEach(reset);

describe("host wiring", () => {
  it("feeds git, activity and creating rows from the stream; the banner stays away", async () => {
    const { services } = makeServices({ vps: { terminals: [agentRecord("t1", "blocked")], doc: undefined } }, {
      extra: { hostData: true, api: api(), pairing: pairing(), hostDataOptions: { stream: { idleMs: 0 } } },
    });
    expect(services.hostData).toBeDefined();
    const { unmount } = await mount(services, <><HostWiring /><HostBanner /></>);
    await until(() => services.hostData!.state.value === "live", "live");
    await until(() => !!gitSource.value, "git");
    expect(treeHost.value?.creating?.map((c) => c.name)).toEqual(["cart-rewrite"]);
    expect(treeHost.value?.watched?.("t11")).toBe(true);
    expect(document.querySelector(".host-banner")).toBeNull();
    await unmount();
    services.hostData!.dispose();
  });

  it("a host that answers 404 on the data routes: unsupported, one quiet banner, nothing fed", async () => {
    const { services } = makeServices({ vps: {} }, { extra: { hostData: true, api: api({ dataDown: true }), pairing: pairing() } });
    const { root, unmount } = await mount(services, <><HostWiring /><HostBanner /></>);
    await until(() => services.hostData!.state.value === "unsupported", "unsupported");
    await act(async () => {});
    expect($(root, ".host-banner")?.textContent).toMatch(/too old/);
    expect(gitSource.value).toBeUndefined();
    await unmount();
    services.hostData!.dispose();
  });

  it("host data 404: the computer's core connection, layout and agents are untouched", async () => {
    const { services } = makeServices({ vps: { terminals: [agentRecord("t1", "blocked")] } }, { extra: { hostData: true, api: api({ dataDown: true }), pairing: pairing() } });
    const before = services.machines.get("vps")!;
    const { unmount } = await mount(services, <HostWiring />);
    await until(() => services.hostData!.state.value === "unsupported", "unsupported");
    const after = services.machines.get("vps")!;
    expect(after.state.status.kind).toBe("connected");
    expect(after.state.terminals.map((t: any) => t.address)).toEqual(before.state.terminals.map((t: any) => t.address));
    expect(after.state.terminals.length).toBeGreaterThan(0);
    await unmount();
    services.hostData!.dispose();
  });

  it("not paired: no store, no banner", async () => {
    const { services } = makeServices({ vps: {} }, { extra: { hostData: true, api: api() } });
    expect(services.hostData).toBeUndefined();
    const { root, unmount } = await mount(services, <HostBanner />);
    expect($(root, ".host-banner")).toBeNull();
    await unmount();
  });

  it("pairing creates the store; unpairing disposes it", async () => {
    const p = new PairingStore(new MemoryStorage());
    const { services } = makeServices({ vps: {} }, { extra: { hostData: true, api: api(), pairing: p } });
    expect(services.hostData).toBeUndefined();
    p.set({ token: "demo-y", device: { name: "p", fingerprint: "f" }, computer: "studio", pairedAt: "", excluded: [] });
    expect(services.hostData).toBeDefined();
    p.set(null);
    expect(services.hostData).toBeUndefined();
  });
});
