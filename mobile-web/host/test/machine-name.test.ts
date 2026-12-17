/**
 * Contract with the app: the machine segment of a push URL (`/#/t/<machine>/...`) and tag is the
 * same name pairing gives this computer's machine entry, so the phone can find that machine
 * (it stores host machines as `host:<name>`).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("node:os", async (importOriginal) => {
  const os = await importOriginal<typeof import("node:os")>();
  return { ...os, hostname: () => "studio.example.lan" };
});

import { agent } from "../../app/src/demo/fake-core";
import { FakeCore } from "../../app/src/demo/fake-core";
import { Host } from "../src/host.ts";
import { thisMachineName } from "../src/machine-name.ts";
import { resolveMachines } from "../src/pairing/machines.ts";
import { pushModule } from "../src/push/index.ts";
import { State } from "../src/state.ts";
import { emptyMachine, makeDist, tmpDir } from "./helpers.ts";
import { FakeBrowser, FakePushService } from "./push/push-helpers.ts";

const hosts: Host[] = [];
let service: FakePushService | undefined;
afterEach(async () => {
  for (const h of hosts.splice(0)) await h.shutdown();
  await service?.stop();
  service = undefined;
});

describe("this computer's machine name", () => {
  it("is the short host name", () => {
    expect(thisMachineName("mac.local")).toBe("mac");
    expect(thisMachineName("studio")).toBe("studio");
    expect(thisMachineName("")).toBe("this-computer");
    expect(thisMachineName()).toBe("studio");
  });

  it("pairing's entry for this computer and the push URL and tag use the same name", async () => {
    // Pairing, with the OS host name (no override).
    const list = await resolveMachines({ runner: async () => ({ code: 1, stdout: "", stderr: "" }), env: {}, username: "me" });
    expect(list.machines[0]!.name).toBe("studio");

    // Push, through the real module wiring.
    service = await new FakePushService().start();
    const dir = tmpDir();
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ graceMs: 0, awayMs: 0 }));
    const m = emptyMachine();
    m.terminals = [agent("t4", "claude-code", "/home/me/api", "blocked", { turn: 1, title: "Allow?" })];
    const core = new FakeCore(m);
    const host = new Host({ state: new State({ dir }), port: 0, dist: makeDist(), coreTransport: () => core.connect(), log: () => {}, modules: [pushModule] });
    host.http.setAuthenticator((t) => (t === "tok" ? { id: "D", name: "phone" } : null));
    // Subscribe before the core connects, so the first look already has a device to push to.
    const b = new FakeBrowser();
    const { PushStore } = await import("../src/push/store.ts");
    new PushStore(host.state).subscribe("D", { endpoint: service.endpoint("a"), keys: b.keys() }, "UA");
    await host.start();
    hosts.push(host);
    const end = Date.now() + 5000;
    while (!service.received.length) {
      if (Date.now() > end) throw new Error("no push");
      await new Promise((r) => setTimeout(r, 10));
    }
    const payload = JSON.parse(b.decrypt(service.received[0]!.body));
    expect(payload.u).toBe(`/#/t/${encodeURIComponent(list.machines[0]!.name)}/t4`);
    expect(payload.tag).toBe(`${list.machines[0]!.name}/t4`);
  });
});
