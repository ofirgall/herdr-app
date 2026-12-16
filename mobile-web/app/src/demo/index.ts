/** Demo mode (`?demo`): the app on fake machines, no SSH and no relay. */
import { MachineStore } from "../core";
import { pinnedFingerprints, type MachineConfig, type Transport } from "../transport";
import type { HostMachine } from "../host/api";
import { PairingStore } from "../host/pairing";
import type { DeviceKey } from "../ssh/keys";
import { loadOrCreateDeviceKey } from "../ssh/keys";
import { HostKeyChangedError, HostKeyRejectedError, KeyNotAuthorizedError, RelayError, type HerdrConnection, type OpenOptions } from "../ssh/ssh";
import { createServices, type Services } from "../ui/services";
import { demoHostFetch, demoPlatformAndPush, showDemoNotification } from "./host";
import { HostApi } from "../host/api";
import { FakeCore, agent, blockedTail, block, webBlock, claudeScreen, plain, serverScreen, shellPrompt, ansi as C, type DemoMachine } from "./fake-core";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A stable made-up host key fingerprint per host. */
export async function demoFingerprint(host: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`demo-host-key:${host}`)));
  return "SHA256:" + btoa(String.fromCharCode(...d)).replace(/=+$/, "");
}

function vps(): DemoMachine {
  return {
    version: "0.1.14",
    installed: ["claude", "pi"],
    terminals: [
      agent("t1", "claude-code", "/home/me/code/api", "blocked", {
        sinceMin: 2, turn: 3, labels: { "herdr.seen": "2" }, title: "Edit src/middleware/limit.ts?",
        screen: claudeScreen("/home/me/code/api", "rate-limit the users endpoint, make the limit configurable", [
          "Read src/routes/users.ts (212 lines)", "Grep \"limit\" in src/ (4 matches)",
        ], blockedTail("src/middleware/limit.ts")),
      }),
      agent("t2", "codex", "/home/me/code/web", "working", {
        sinceMin: 6, turn: 1, labels: { "herdr.seen": "1" },
        screen: `${C.bold}>_ OpenAI Codex${C.reset} ${C.dim}(research preview)${C.reset}\r\n\r\n${C.purple}user${C.reset}\r\nfix the flaky checkout test\r\n\r\n${C.purple}codex${C.reset}\r\nLooking at test/checkout.spec.ts…\r\n`,
      }),
      agent("t3", "claude-code", "/home/me/code/api", "idle", {
        sinceMin: 14, turn: 4, labels: { "herdr.seen": "3", "herdr.pinned": "1" },
        screen: claudeScreen("/home/me/code/api", "write the migration for the audit table", ["Write migrations/0042_audit.sql", "Bash npm run migrate (ok)"], `${C.green}⏺${C.reset} The audit table is in. Run it on staging next?\r\n\r\n${C.gray}>${C.reset} `),
      }),
      agent("t4", "pi", "/home/me/notes", "idle", {
        sinceMin: 95, turn: 2, labels: { "herdr.seen": "2" },
        screen: `${C.blue}pi${C.reset} ${C.dim}v0.9${C.reset}\r\n\r\n${C.gray}>${C.reset} summarise yesterday's notes\r\n\r\nThree threads: the billing bug, the relay deploy, and the Q1 plan.\r\n\r\n${C.gray}>${C.reset} `,
      }),
      plain("t5", "server", "/home/me/code/web", "npm run dev", serverScreen()),
      plain("t6", "shell", "/home/me/code/api", "bash", `${shellPrompt("~/code/api")}git status\r\nOn branch main\r\nnothing to commit, working tree clean\r\n${shellPrompt("~/code/api")}`),
    ],
    spaces: [
      { id: "s-api", name: "api", folder: "/home/me/code/api", tabs: [
        { id: "c1", name: "agents", root: { id: "r1", type: "row", children: [block("p1", "t1"), block("p2", "t3")] } },
        { id: "c2", name: "shell", root: block("p6", "t6") },
      ] },
      { id: "s-web", name: "web", folder: "/home/me/code/web", tabs: [
        { id: "c3", name: "work", root: { id: "r3", type: "column", children: [block("p3", "t2"), block("p5", "t5"), webBlock("w1", "http://localhost:5173/")] } },
      ] },
      { id: "s-notes", name: "notes", folder: "/home/me/notes", tabs: [{ id: "c4", name: "", root: block("p4", "t4") }] },
    ],
    script: [
      // codex finishes its turn: Working → Done.
      { at: 12_000, run: (core) => { core.output("t2", `\r\nThe test waited on a timer; it now awaits the cart event. 3 runs green.\r\n`); core.setStatus("t2", "idle", { turn: 2 }); } },
      // pi gets a new task, then asks something.
      { at: 18_000, run: (core) => core.setStatus("t4", "working") },
      { at: 30_000, run: (core) => { core.output("t4", `\r\nShould I file the billing bug as P1? (y/n) `); core.setStatus("t4", "blocked", { title: "File the billing bug as P1? (y/n)" }); } },
    ],
  };
}

function mac(): DemoMachine {
  return {
    version: "0.1.12",
    installed: ["claude", "codex", "pi"],
    terminals: [
      agent("t1", "claude-code", "/Users/me/code/app", "done", {
        sinceMin: 41, turn: 2, labels: { "herdr.seen": "1" },
        screen: claudeScreen("/Users/me/code/app", "bump the iOS deployment target", ["Edit project.yml", "Bash xcodegen (ok)"], `${C.green}⏺${C.reset} Done: deployment target is 17.0.\r\n\r\n${C.gray}>${C.reset} `),
      }),
    ],
    spaces: [{ id: "s-app", name: "app", folder: "/Users/me/code/app", tabs: [{ id: "c1", name: "", root: block("p1", "t1") }] }],
  };
}

/** The paired computer of the onboarding demo: its core reaches mb-air (agents forwarded as `mb-air/tN`) and nas (down). */
function studio(): DemoMachine {
  return {
    version: "0.1.14",
    installed: ["claude", "codex"],
    terminals: [
      agent("t1", "claude-code", "/Users/me/code/site", "working", {
        sinceMin: 3, turn: 2, labels: { "herdr.seen": "1" },
        screen: claudeScreen("/Users/me/code/site", "move the blog to the new layout", ["Read src/layouts/Post.astro"]),
      }),
      // mb-air's agents, forwarded by studio's core.
      agent("mb-air/t1", "claude-code", "/Users/me/code/ios", "blocked", {
        sinceMin: 1, turn: 1, title: "Edit Tests/Snapshots.swift?",
        screen: claudeScreen("/Users/me/code/ios", "fix the failing snapshot tests", ["Read Tests/Snapshots.swift"], blockedTail("Tests/Snapshots.swift")),
      }),
      agent("mb-air/t3", "codex", "/Users/me/code/ios", "working", {
        sinceMin: 5, turn: 1, labels: { "herdr.seen": "1" },
        screen: `${C.bold}>_ OpenAI Codex${C.reset}\r\n\r\n${C.purple}user${C.reset}\r\nbump the app to Swift 6 strict concurrency\r\n\r\n${C.purple}codex${C.reset}\r\nLooking at Package.swift…\r\n`,
      }),
    ],
    spaces: [{ id: "s-site", name: "site", folder: "/Users/me/code/site", tabs: [
      // The dev server's page and the docs beside the agent, a report file floating over them.
      { id: "c1", name: "", root: { id: "r1", type: "row", children: [block("p1", "t1"), { id: "st", type: "stack", active: "w1", children: [webBlock("w1", "http://127.0.0.1:4321/"), webBlock("w2", "https://docs.astro.build/en/getting-started/")] }],
        floating: [{ id: "w3", content: { mod: "@web", props: { url: "file:///Users/me/code/site/report.html" } }, edge: "right" }] } },
      { id: "c2", name: "nas", root: webBlock("w4", "http://nas.local:8080/") },
    ] }],
    remotes: [
      {
        name: "mb-air", state: "connected", host: "mb-air.tail0.ts.net", installed: ["claude", "codex", "pi"],
        spaces: [{ id: "s-ios", name: "ios", folder: "/Users/me/code/ios", tabs: [
          { id: "c1", name: "agents", root: { id: "r1", type: "row", children: [block("p1", "t1"), block("p3", "t3"), webBlock("w1", "http://localhost:5174/d/notes")] } },
        ] }],
      },
      { name: "nas", state: "unavailable", host: "nas.local", why: "nas: ssh: connect to host nas.local port 22: Operation timed out" },
    ],
  };
}

function emptyMachine(): DemoMachine {
  return { version: "0.1.14", installed: ["claude"], terminals: [], spaces: [] };
}

/** Machines by host. Unknown hosts get an empty machine. */
const cores = new Map<string, FakeCore>();
function coreFor(host: string): FakeCore {
  let c = cores.get(host);
  if (!c) {
    c = new FakeCore(host === "vps.example.net" ? vps() : host === "mac-mini.local" ? mac() : host === "127.0.0.1" ? studio() : emptyMachine());
    cores.set(host, c);
  }
  return c;
}

/** A transport for a machine without `hc`: the login shell says so on stderr and exits. */
function missingCore(): Transport {
  let close: ((r: string) => void) | undefined;
  let err: ((b: Uint8Array) => void) | undefined;
  return {
    write() { setTimeout(() => { err?.(new TextEncoder().encode("sh: 1: hc: not found\n")); close?.("exited with status 127"); }, 50); },
    onData() {}, onStderr(cb) { err = cb; }, onClose(cb) { close = cb; }, close() {},
  };
}

/**
 * Stands in for `openHerdrTransport`. Hosts: vps.example.net, mac-mini.local (agents),
 * anything with "down" or "lab" (relay times out), "nokey" (key not authorized),
 * "nocore" (hc missing), "old" (core too old), anything else (an empty machine).
 */
export async function demoOpen(machine: MachineConfig, _key: DeviceKey, opts: OpenOptions): Promise<HerdrConnection> {
  await sleep(300 + Math.random() * 400);
  const host = machine.host.toLowerCase();
  if (/down|lab/.test(host)) { await sleep(1500); throw new RelayError("timed out connecting"); }
  const presented = await demoFingerprint(host);
  const pinned = pinnedFingerprints(machine);
  if (pinned.length) {
    if (!pinned.includes(presented)) throw new HostKeyChangedError(pinned.join(", "), presented);
  } else if (!(await opts.onHostKey(presented))) {
    throw new HostKeyRejectedError(presented);
  }
  if (/nokey/.test(host)) throw new KeyNotAuthorizedError();
  if (/nocore/.test(host)) return { transport: missingCore(), hostKeyFingerprint: presented };
  if (/old/.test(host)) {
    const c = cores.get(host) ?? new FakeCore({ ...emptyMachine(), version: "0.1.5" });
    cores.set(host, c);
    return { transport: c.connect(), hostKeyFingerprint: presented };
  }
  return { transport: coreFor(host).connect(), hostKeyFingerprint: presented };
}

async function seed(store: MachineStore): Promise<void> {
  const relay = { relayUrl: "wss://relay.example.net", relayToken: "demo", port: 22 };
  store.add({ id: "vps", name: "vps", host: "vps.example.net", user: "me", ...relay, hostKeyFingerprint: await demoFingerprint("vps.example.net") });
  store.add({ id: "mac", name: "mac", host: "mac-mini.local", user: "me", ...relay, hostKeyFingerprint: await demoFingerprint("mac-mini.local") });
  store.add({ id: "lab", name: "lab", host: "lab.home.arpa", user: "pi", ...relay });
  store.add({ id: "box", name: "build-box", host: "build.example.net", user: "ci", ...relay, hostKeyFingerprint: "SHA256:Xq3pZ9m2r0QkYv1J5d8wTfHcLb7nEaU4sGiKoRtPyWM" });
}

async function demoKey(): Promise<DeviceKey> {
  try {
    return await loadOrCreateDeviceKey("browser");
  } catch {
    const line = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDemoKeyOnlyForTheDemoModeOfTheHerdrPhoneApp herdr-browser";
    return { publicKeyLine: line, fingerprint: "SHA256:demo", comment: "herdr-browser" } as DeviceKey;
  }
}

/** What the demo host hands over at pairing (and on refresh): only the computer; it reaches the others. */
async function demoHostMachines(): Promise<HostMachine[]> {
  return [{ name: "studio", host: "127.0.0.1", port: 22, user: "me", fingerprints: [await demoFingerprint("127.0.0.1")], source: "host" }];
}

/**
 * `?demo`: four machines added by hand. `?demo=onboard`: a fresh phone (welcome, pairing with
 * DEMO-CODE, notifications, Settings); `&reset` starts it over. See host.ts for the other switches.
 */
export async function createDemoServices(): Promise<Services> {
  const q = new URLSearchParams(location.search);
  const onboard = q.get("demo") === "onboard";
  const KEY = onboard ? "herdr.demo.onboard.machines.v1" : "herdr.demo.machines.v1";
  const PAIR_KEY = onboard ? "herdr.demo.onboard.pairing.v1" : "herdr.demo.pairing.v1";
  if (q.has("reset")) for (const k of [KEY, PAIR_KEY, "herdr.demo.push.v1"]) localStorage.removeItem(k);
  const fresh = !localStorage.getItem(KEY);
  // Seed before the manager starts, so the first sessions use the pinned keys.
  const seedStore = new MachineStore(localStorage, KEY);
  if (fresh && !onboard) await seed(seedStore);
  const hostMachines = await demoHostMachines();
  const { platform, pushDeps } = demoPlatformAndPush(q);
  const services = createServices({
    store: new MachineStore(localStorage, KEY),
    open: demoOpen,
    deviceKey: demoKey,
    clipboard: {
      writeText: (t) => navigator.clipboard?.writeText(t) ?? Promise.resolve(),
      readText: () => navigator.clipboard?.readText().catch(() => "ls") ?? Promise.resolve("ls"),
    },
    demo: true,
    api: new HostApi(demoHostFetch({
      machines: () => hostMachines,
      excluded: () => [],
      noHost: q.has("nohost"),
      web: { down: q.has("webdown"), error: Number(q.get("weberr")) || undefined },
    })),
    pairing: new PairingStore(localStorage, PAIR_KEY),
    relayUrl: () => "wss://studio.tail0.ts.net",
    platform,
    pushDeps,
    deviceName: "iphone",
  });
  // What a needs-you push for the first waiting agent would show (the host's payload shape).
  services.fakePush = async () => {
    const row = services.machines.inbox().find((r) => r.group === "needs-you");
    const machine = row ? services.machines.get(row.machineId)?.config.name ?? row.machineId : "";
    showDemoNotification(row
      ? { t: `${row.program} · ${row.place} needs you`, b: row.title, u: `/#/t/${encodeURIComponent(machine)}/${encodeURIComponent(row.address)}` }
      : { t: "Herdr test", b: "Notifications work.", u: "/#/" });
  };
  return services;
}
