// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MachineConfig } from "../../src/transport";
import { PairScreen, pairTiming } from "../../src/ui/screens/Pair";
import { SettingsScreen } from "../../src/ui/screens/Settings";
import { WelcomeScreen } from "../../src/ui/screens/Welcome";
import { MachinesScreen } from "../../src/ui/screens/Machines";
import { $, $$, byText, click, mount, typeInto } from "./render";
import { agentRecord, config, fakeKey, makeServices, until } from "./setup";
import { TOKEN, hostMachine, paired } from "../host/fake-host";
import { pushEnv, type PushEnvOptions } from "../host/fake-push";

let cleanup: (() => unknown)[] = [];
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => {
  pairTiming.pollMs = 5;
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k));
});
afterEach(async () => {
  for (const f of cleanup.splice(0)) await f();
  location.hash = "";
  // The device token is a bearer secret: nothing may print it.
  for (const s of consoleSpies) {
    for (const call of s.mock.calls) expect(JSON.stringify(call.map(String))).not.toContain(TOKEN);
    s.mockRestore();
  }
});

async function screen(ui: any, o: PushEnvOptions = {}, machines: Parameters<typeof makeServices>[0] = {}, configs?: MachineConfig[]) {
  const env = pushEnv({ paired: false, ...o });
  const s = makeServices(machines, { configs: configs ?? Object.keys(machines).map((id) => config(id)), extra: { ...env.extra, deviceName: "iphone" } });
  const m = await mount(s.services, ui);
  cleanup.push(m.unmount, () => s.services.machines.dispose());
  return { ...env, ...s, ...m };
}

const field = (root: HTMLElement, label: string) => $$(root, ".field").find((f) => f.querySelector("span")?.textContent === label)!.querySelector("input")!;

describe("welcome", () => {
  it("in the installed app: pair, or add a machine by hand", async () => {
    const { root } = await screen(<WelcomeScreen />, { standalone: true });
    expect(byText(root, "a", "Pair with your computer")?.getAttribute("href")).toBe("#/pair");
    expect(byText(root, "a", "Add a machine by hand")?.getAttribute("href")).toBe("#/machines/add");
    expect(root.textContent).not.toContain("Add Herdr to your Home Screen");
  });

  it("in an iOS Safari tab: the Add to Home Screen steps, and pairing only in the installed app", async () => {
    const { root } = await screen(<WelcomeScreen />, { standalone: false, ios: true });
    expect(root.textContent).toContain("Add Herdr to your Home Screen");
    expect($$(root, ".steps li").map((l) => l.textContent?.trim())).toEqual([
      "1Tap Share  in Safari's toolbar.", "2Choose Add to Home Screen, then Add.", "3Open Herdr from the new icon.",
    ]);
    expect(root.textContent).toContain("Pair from the installed app");
    expect(byText(root, "a", "Pair with your computer")).toBeNull();
  });
});

describe("pairing", () => {
  async function pairScreen(o: PushEnvOptions = {}) {
    const e = await screen(<PairScreen />, o);
    await until(() => !!$(e.root, ".code-input") || /isn't served/.test(e.root.textContent ?? ""), "checked the host");
    return e;
  }
  const submit = async (root: HTMLElement, code: string) => {
    await typeInto($(root, ".code-input"), code);
    await click(byText(root, "button", "Pair"));
  };

  it("says when the app isn't served by a Herdr host", async () => {
    const env = pushEnv({ paired: false });
    env.host.health = null;
    const s = makeServices({}, { extra: env.extra });
    const m = await mount(s.services, <PairScreen />);
    cleanup.push(m.unmount);
    await until(() => /isn't served by a Herdr host/.test(m.root.textContent ?? ""), "no-host note");
    expect(byText(m.root, "a", "Add a machine by hand")).not.toBeNull();
  });

  it("is forgiving with the code: uppercase, auto-dash, look-alikes", async () => {
    const { root } = await pairScreen();
    await typeInto($(root, ".code-input"), "abcdo1il");
    expect(($(root, ".code-input") as HTMLInputElement).value).toBe("ABCD-0111");
    expect((byText(root, "button", "Pair") as HTMLButtonElement).disabled).toBe(false);
  });

  it("sends the code, the phone's key and its name; while waiting shows this phone's fingerprint", async () => {
    const { root, host } = await pairScreen();
    await typeInto(field(root, "This phone's name"), "Ofir's iPhone");
    await submit(root, "abcd-2345");
    await until(() => !!$(root, "[data-testid=own-fingerprint]"), "waiting");
    expect($(root, "[data-testid=own-fingerprint]")!.textContent).toBe(fakeKey.fingerprint);
    expect(root.textContent).toContain("Check this matches your computer");
    expect(host.calls("/api/pair", "POST")[0]!.body).toEqual({ code: "ABCD2345", publicKeyLine: fakeKey.publicKeyLine, deviceName: "Ofir's iPhone" });
    await until(() => host.calls("/api/pair/req-1").length >= 2, "polling");
  });

  it("stops polling when leaving the screen", async () => {
    const e = await pairScreen();
    await submit(e.root, "abcd-2345");
    await until(() => e.host.calls("/api/pair/req-1").length >= 1, "polling");
    await e.unmount();
    const n = e.host.calls("/api/pair/req-1").length;
    await new Promise((r) => setTimeout(r, 40));
    expect(e.host.calls("/api/pair/req-1").length).toBe(n);
  });

  const refusals: [string, { status: number; reason?: string }, RegExp][] = [
    ["wrong code", { status: 403, reason: "wrong" }, /Wrong code/],
    ["no pairing in progress", { status: 403, reason: "none" }, /No pairing is in progress/],
    ["expired code", { status: 410, reason: "expired" }, /code expired.*herdr-mobile pair again/],
    ["used code", { status: 410, reason: "used" }, /already used/],
    ["locked", { status: 429, reason: "locked" }, /Too many wrong codes/],
    ["bad format", { status: 400, reason: "invalid" }, /isn't a pairing code/],
  ];
  for (const [what, answer, msg] of refusals) {
    it(`a refused code (${what}) says so, and the code can be typed again`, async () => {
      const { root, host } = await pairScreen();
      host.pairAnswer = answer;
      await submit(root, "abcd-2345");
      await until(() => !!$(root, "[role=alert]"), "error");
      expect($(root, "[role=alert]")!.textContent).toMatch(msg);
      expect($(root, ".code-input")).not.toBeNull();
    });
  }

  const ends: [string, any, RegExp][] = [
    ["declined", { state: "declined" }, /Pairing declined/],
    ["expired", { state: "expired" }, /The request expired/],
    ["failed", { state: "failed", error: "could not write ~/.ssh/authorized_keys" }, /Pairing failed on the computer[\s\S]*authorized_keys/],
  ];
  for (const [what, poll, msg] of ends) {
    it(`${what} while waiting: a clear message and a way back`, async () => {
      const { root, host, store, pairing } = await pairScreen();
      host.polls = [{ state: "waiting" }, poll];
      await submit(root, "abcd-2345");
      await until(() => msg.test(root.textContent ?? ""), what);
      expect(store.list()).toEqual([]);
      expect(pairing.get()).toBeNull();
      await click(byText(root, "button", "Start over"));
      expect($(root, ".code-input")).not.toBeNull();
    });
  }

  it("paired: stores the token and the machines (same-origin relay, token, pinned set), shows what was left out, then the notifications step", async () => {
    const { root, host, store, pairing, requestPermission } = await pairScreen();
    host.polls = [{ state: "waiting" }, paired([hostMachine("studio", "127.0.0.1"), hostMachine("vps", "203.0.113.9", { port: 2200, fingerprints: ["SHA256:a", "SHA256:b"] })], [{ name: "pi", reason: "reached through a command" }])];
    await submit(root, "abcd-2345");
    await until(() => /Paired with studio/.test(root.textContent ?? ""), "paired");
    expect(pairing.get()).toMatchObject({ token: TOKEN, computer: "studio" });
    expect(store.list().map((m) => ({ id: m.id, relayUrl: m.relayUrl, relayToken: m.relayToken, pins: m.hostKeyFingerprints, source: m.source }))).toEqual([
      { id: "host:studio", relayUrl: "wss://studio.tail0.ts.net", relayToken: TOKEN, pins: ["SHA256:studio-ed25519"], source: "host" },
      { id: "host:vps", relayUrl: "wss://studio.tail0.ts.net", relayToken: TOKEN, pins: ["SHA256:a", "SHA256:b"], source: "host" },
    ]);
    expect($(root, "[aria-label='Not reachable']")!.textContent).toContain("pi reached through a command");
    await click(byText(root, "button", "Continue"));
    expect(root.textContent).toContain("Turn on notifications");
    expect(byText(root, "button", "Not now")).not.toBeNull();
    await until(() => !(byText(root, "button", "Turn on notifications") as HTMLButtonElement).disabled, "state known");
    await click(byText(root, "button", "Turn on notifications"));
    await until(() => location.hash === "#/", "done");
    expect(requestPermission).toHaveBeenCalled();
    expect(host.calls("/api/push/subscribe")).toHaveLength(1);
  });

  it("Not now skips notifications", async () => {
    const { root, host } = await pairScreen();
    host.polls = [paired([hostMachine("studio", "127.0.0.1")])];
    await submit(root, "abcd-2345");
    await until(() => !!byText(root, "button", "Continue"), "paired");
    await click(byText(root, "button", "Continue"));
    await click(byText(root, "button", "Not now"));
    expect(location.hash).toBe("#/");
    expect(host.calls("/api/push/subscribe")).toHaveLength(0);
  });

  it("in an iOS Safari tab the pair screen shows the install steps instead of the form", async () => {
    const { root } = await screen(<PairScreen />, { standalone: false, ios: true });
    await until(() => /Add Herdr to your Home Screen/.test(root.textContent ?? ""), "steps");
    expect($(root, ".code-input")).toBeNull();
  });
});

describe("settings", () => {
  const sw = (root: HTMLElement, name: string) => $$(root, "[role=switch]").find((s) => document.getElementById(s.getAttribute("aria-labelledby")!)?.textContent === name) as HTMLButtonElement;
  async function settings(o: PushEnvOptions = {}) {
    const e = await screen(<SettingsScreen />, { paired: true, ...o });
    await until(() => !!e.root.querySelector(".setting-note") && !!$(e.root, "[data-testid=device-fingerprint]")?.textContent?.startsWith("SHA256"), "loaded");
    await new Promise((r) => setTimeout(r, 10));
    return e;
  }
  const note = (root: HTMLElement) => sw(root, "Notifications").closest(".setting")!.querySelector(".setting-note")!.textContent;

  it("disabled with the reason: iOS tab, blocked, plain HTTP", async () => {
    for (const [o, text] of [
      [{ standalone: false, ios: true }, "Add to Home Screen to get notifications."],
      [{ permission: "denied" as const }, "Blocked in system settings"],
      [{ secure: false }, "Unavailable over plain HTTP"],
    ] as const) {
      const { root } = await settings(o);
      expect(sw(root, "Notifications").disabled).toBe(true);
      expect(note(root)).toContain(text);
    }
  });

  it("in the installed app: off, then on from a tap (subscribe), then off again (unsubscribe)", async () => {
    const e = await settings({ standalone: true, ios: true });
    const s = () => sw(e.root, "Notifications");
    expect(s().disabled).toBe(false);
    expect(s().getAttribute("aria-checked")).toBe("false");
    expect($(e.root, "[data-testid=subscription]")!.textContent).toContain("not subscribed");
    await click(s());
    await until(() => s().getAttribute("aria-checked") === "true", "on");
    expect(e.host.calls("/api/push/subscribe", "POST")).toHaveLength(1);
    expect($(e.root, "[data-testid=subscription]")!.textContent).toContain("This phone is subscribed");
    await click(s());
    await until(() => s().getAttribute("aria-checked") === "false", "off");
    expect(e.host.calls("/api/push/unsubscribe", "POST")[0]!.body).toEqual({ endpoint: "https://web.push.apple.com/abc" });
  });

  it("Needs you, Finished and Hide agent text come from the host and are saved with PUT", async () => {
    const e = await settings();
    await until(() => e.host.calls("/api/push/prefs", "GET").length === 1 && !sw(e.root, "Finished").disabled, "prefs");
    expect(sw(e.root, "Needs you").getAttribute("aria-checked")).toBe("true");
    expect(sw(e.root, "Finished").getAttribute("aria-checked")).toBe("false");
    await click(sw(e.root, "Finished"));
    await until(() => e.host.calls("/api/push/prefs", "PUT").length === 1, "put");
    expect(e.host.calls("/api/push/prefs", "PUT")[0]!.body).toEqual({ finished: true });
    await click(sw(e.root, "Hide agent text"));
    await until(() => e.host.calls("/api/push/prefs", "PUT").length === 2, "put 2");
    expect(e.host.prefs).toEqual({ needsYou: true, finished: true, hideText: true, commandDone: true, ezJobs: true });
  });

  it("Command finished and Worktrees switches show when the host has those prefs, and are saved", async () => {
    const e = await settings();
    await until(() => !sw(e.root, "Finished").disabled, "prefs");
    expect(sw(e.root, "Command finished").getAttribute("aria-checked")).toBe("true");
    expect(sw(e.root, "Worktrees").getAttribute("aria-checked")).toBe("true");
    expect(byText(e.root, "*", "Pull request")).toBeNull();
    await click(sw(e.root, "Command finished"));
    await click(sw(e.root, "Worktrees"));
    await until(() => e.host.calls("/api/push/prefs", "PUT").length === 2, "puts");
    expect(e.host.calls("/api/push/prefs", "PUT").map((c) => c.body)).toEqual([{ commandDone: false }, { ezJobs: false }]);
    expect(sw(e.root, "Command finished").getAttribute("aria-checked")).toBe("false");
  });

  it("a host without those prefs shows neither switch", async () => {
    const e = await settings();
    e.unmount();
    e.host.prefs = { needsYou: true, finished: false, hideText: false } as typeof e.host.prefs;
    e.services.host.pairing.patch({ prefs: undefined });
    const m = await mount(e.services, <SettingsScreen />);
    cleanup.push(m.unmount);
    await until(() => e.host.calls("/api/push/prefs", "GET").length >= 2 && !sw(m.root, "Finished").disabled, "old prefs");
    expect(sw(m.root, "Command finished")).toBeUndefined();
    expect(sw(m.root, "Worktrees")).toBeUndefined();
    expect(sw(m.root, "Needs you")).toBeDefined();
  });

  it("shows this device's name and key fingerprint; Unpair forgets the token and host machines and says how to revoke", async () => {
    const e = await screen(<SettingsScreen />, { paired: true }, { "host:studio": {}, lab: {} }, [config("host:studio", { name: "studio", source: "host" }), config("lab")]);
    await until(() => $(e.root, "[data-testid=device-fingerprint]")!.textContent === fakeKey.fingerprint, "fingerprint");
    expect(e.root.textContent).toContain("iphone");
    await click(byText(e.root, "button", "Unpair"));
    await click(byText(document.querySelector(".sheet")!, "button", "Unpair"));
    await until(() => /herdr-mobile revoke iphone/.test(e.root.textContent ?? ""), "revoke note");
    expect(e.pairing.get()).toBeNull();
    expect(e.store.list().map((m) => m.id)).toEqual(["lab"]);
  });
});

describe("machines from the host", () => {
  it("labels host machines, refreshes with the button: new machine in, gone host machine out, manual untouched", async () => {
    const machines = { "host:studio": { terminals: [agentRecord("t1", "idle")] }, "host:old": {}, lab: {} };
    const configs = [
      config("host:studio", { name: "studio", source: "host", hostComputer: "studio" }),
      config("host:old", { name: "old", source: "host", hostComputer: "studio" }),
      config("lab"),
    ];
    const e = await screen(<MachinesScreen />, { paired: true }, machines, configs);
    const names = () => $$(e.root, ".machine .name").map((n) => n.textContent);
    expect(names()).toEqual(["studioYour computer", "oldFrom studio", "lab"]);
    e.host.machines = [hostMachine("studio", "host:studio.example"), hostMachine("vps", "vps.example")];
    await click($(e.root, "[aria-label='Refresh from studio']"));
    await until(() => /Up to date with studio/.test(e.root.textContent ?? ""), "refreshed");
    expect(e.store.list().map((m) => m.id)).toEqual(["host:studio", "lab", "host:vps"]);
    expect(e.store.get("lab")).toEqual(configs[2]);
    expect(e.root.textContent).toContain("1 added · 1 removed");
  });

  it("pull to refresh at the top of the page", async () => {
    const e = await screen(<MachinesScreen />, { paired: true }, { "host:studio": {} }, [config("host:studio", { name: "studio", source: "host" })]);
    e.host.machines = [hostMachine("studio", "host:studio.example")];
    const touch = (type: string, y: number) => {
      const ev = new Event(type, { bubbles: true }) as any;
      ev.touches = y < 0 ? [] : [{ clientY: y }];
      window.dispatchEvent(ev);
    };
    const { act } = await import("preact/test-utils");
    await act(() => { touch("touchstart", 10); touch("touchmove", 120); });
    expect(e.root.textContent).toContain("Release to refresh");
    await act(() => { touch("touchend", -1); });
    await until(() => e.host.calls("/api/machines").length === 1, "refreshed");
  });

  it("a refresh failure is shown (e.g. the phone was revoked)", async () => {
    const e = await screen(<MachinesScreen />, { paired: true }, { "host:studio": {} }, [config("host:studio", { name: "studio", source: "host" })]);
    e.pairing.patch({ token: "revoked" });
    await click($(e.root, "[aria-label='Refresh from studio']"));
    await until(() => !!$(e.root, "[role=alert]"), "error");
    expect($(e.root, "[role=alert]")!.textContent).toContain("revoked");
  });

  it("without pairing there is no refresh, and the gear opens Settings", async () => {
    const e = await screen(<MachinesScreen />, { paired: false }, { lab: {} });
    expect($(e.root, "[aria-label^='Refresh']")).toBeNull();
    expect($(e.root, "[aria-label='Settings']")!.getAttribute("href")).toBe("#/settings");
  });
});
