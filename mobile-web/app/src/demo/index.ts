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
import { gitSource } from "../ui/git";
import { setDemoSpawn } from "./host-routes/create";
import { FakeCore, agent, blockedTail, block, webBlock, claudeScreen, plain, serverScreen, shellPrompt, ansi as C, type DemoMachine } from "./fake-core";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A stable made-up host key fingerprint per host. */
export async function demoFingerprint(host: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`demo-host-key:${host}`)));
  return "SHA256:" + btoa(String.fromCharCode(...d)).replace(/=+$/, "");
}


const MIN = 60_000;
const iso = (ago: number) => new Date(Date.now() - ago).toISOString();
const noChecks = { pass: 0, fail: 0, pending: 0, skipped: 0 };
const pr = (number: number, title: string, branch: string, more: Record<string, unknown> = {}) => ({
  number, title, branch, url: `https://github.com/acme/app/pull/${number}`, author: "me", created_at: iso(number * 30 * MIN),
  draft: false, conflict: false, queued: null, review: null, ci: "none", ci_counts: noChecks, checks: [], threads: { human: 0, bot: 0 }, merged_at: null, ...more,
});

/** The computer's `herdr.pull-requests` document: failing, running, approved, draft, merged, conflicts, threads with and without details, a rate limit and a per-repo error. */
export function demoPrs(): unknown {
  const run = (n: number) => `https://github.com/acme/app/actions/runs/${n}`;
  return {
    v: 1, lease: { owner: "demo", expires: Date.now() + 5 * MIN }, polled_at: Date.now() - 40_000, rate: { remaining: 4712, reset_at: Date.now() + 40 * MIN }, error: null,
    repos: {
      "acme/app": {
        error: null,
        open: [
          pr(412, "DR-1234 rate-limit the tree: add mobile tree", "mobile-tree", {
            conflict: true, review: "changes", ci: "fail", ci_counts: { pass: 14, fail: 1, pending: 1, skipped: 3 },
            checks: [{ name: "lint", state: "failure", url: run(1) }, { name: "e2e (chrome)", state: "pending", url: run(2) }],
            threads: { human: 2, bot: 1 }, body: "Adds the **tree** with [docs](https://example.com).\n\nSecond paragraph.",
            additions: 1284, deletions: 317, files: 23, reviewers: [{ login: "sam", state: "changes" }, { login: "kim", state: "approved" }],
            unresolved: [
              { author: "sam", bot: false, at: iso(20 * MIN), body: "Why not use the shared helper here? It already handles nesting.", path: "mobile-web/app/src/model/tree.ts", url: "https://github.com/acme/app/pull/412#discussion_r1", replies: 2 },
              { author: "sam", bot: false, at: iso(50 * MIN), body: "Rename this.", path: "a.ts", url: "https://github.com/acme/app/pull/412#discussion_r2", replies: 0 },
              { author: "lint-bot", bot: true, at: iso(90 * MIN), body: "Style nit: prefer const.", path: "b/c/d.ts", url: "https://github.com/acme/app/pull/412#discussion_r3", replies: 0 },
            ],
          }),
          pr(88, "wip: retry the checkout", "retry-wip", { draft: true, ci: "fail", ci_counts: { pass: 0, fail: 1, pending: 0, skipped: 0 }, checks: [{ name: "build", state: "failure", url: run(3) }], threads: { human: 2, bot: 0 } }),
          pr(57, "Bump the router", "bump-router", { ci: "pending", ci_counts: { pass: 9, fail: 0, pending: 2, skipped: 0 }, checks: [{ name: "e2e", state: "in_progress", url: run(4) }, { name: "unit", state: "queued", url: run(5) }] }),
          pr(41, "Fix login redirect", "fix-login", { review: "approved", ci: "pass", ci_counts: { pass: 7, fail: 0, pending: 0, skipped: 1 }, checks: [] }),
        ],
        merged: [pr(38, "Add retry", "retry", { merged_at: iso(70 * MIN) })],
      },
      "acme/site": {
        error: null, merged: [],
        // Threads counted, but no per-thread details in the document.
        open: [pr(15, "Blog layout", "blog-layout", { review: "required", ci: "pass", ci_counts: { pass: 5, fail: 0, pending: 0, skipped: 0 }, threads: { human: 3, bot: 1 } })],
      },
      "acme/docs": { error: "GitHub rate limit; retrying in 2 min", merged: [], open: [pr(9, "Document the relay", "relay-docs", { ci: "pass", ci_counts: { pass: 2, fail: 0, pending: 0, skipped: 0 } })] },
      "other/legacy": { error: "gh: HTTP 502: Bad Gateway", merged: [], open: [pr(3, "Drop python 2", "py3", { ci: "fail", ci_counts: { pass: 1, fail: 1, pending: 0, skipped: 0 }, checks: [{ name: "py3", state: "failure", url: run(6) }] })] },
      "other/app": { error: null, merged: [], open: [pr(7, "Bump deps", "bump", { author: "dependabot", review: "required", ci: "pending", ci_counts: { pass: 3, fail: 0, pending: 1, skipped: 0 }, checks: [{ name: "test", state: "in_progress", url: run(9) }] })] },
    },
  };
}

/** `herdr.space-meta`: two groups, a worktree chain 3 deep under `web`, a minimized space, links. */
export function demoMeta(): unknown {
  return {
    v: 1,
    groups: [{ id: "g-work", name: "Work", machine: null }, { id: "g-home", name: "Personal", machine: null }],
    spaces: {
      "s-api": { group: "g-work", links: { pr: "https://github.com/acme/app/pull/412", docs: "https://example.com/api" } },
      "s-web": { group: "g-work" },
      "s-web-1": { parent: "s-web", folder: "/home/me/code/web-wt/checkout-v2" },
      "s-web-2": { parent: "s-web-1", folder: "/home/me/code/web-wt/checkout-v2-fix" },
      "s-web-3": { parent: "s-web-2", folder: "/home/me/code/web-wt/checkout-v2-fix-2" },
      "s-notes": { group: "g-home", minimized: true },
    },
  };
}

/**
 * `herdr.conversations` of the demo's vps: a group of the person's own, a pinned chat, a manual nesting, a title,
 * and an archived chat. The sessions are the running terminals' and `host-routes/chats.ts` seeds.
 */
export function demoConversations(): unknown {
  return {
    v: 1,
    groups: [{ id: "g-auth", name: "Auth work" }],
    chats: {
      "claude:c-audit": { pinned: Date.now() - 3 * 60 * MIN },
      "claude:c-limit": { group: "g-auth", title: "Rate limits" },
      "claude:c-login": { parent: "claude:c-limit" },
      "claude:v-pair-1": { group: "g-auth" },
      "codex:v-deploy-1": { archived: Date.now() - 26 * 60 * MIN },
    },
  };
}

/** Where the demo's checkouts are (the host's `places` in a paired setup). */
const DEMO_BRANCH: Record<string, string> = { "s-api": "mobile-tree", "s-web": "retry-wip", "s-web-1": "checkout-v2", t11: "fix-login", t12: "mobile-tree", t7: "checkout-v2" };

function vps(): DemoMachine {
  return {
    version: "0.1.14",
    installed: ["claude", "pi"],
    terminals: [
      agent("t1", "claude-code", "/home/me/code/api", "blocked", { session: { agent: "claude", id: "c-limit" },
        sinceMin: 2, turn: 3, labels: { "herdr.seen": "2" }, title: "Edit src/middleware/limit.ts?",
        screen: claudeScreen("/home/me/code/api", "rate-limit the users endpoint, make the limit configurable", [
          "Read src/routes/users.ts (212 lines)", "Grep \"limit\" in src/ (4 matches)",
        ], blockedTail("src/middleware/limit.ts")),
      }),
      agent("t2", "codex", "/home/me/code/web", "working", { session: { agent: "codex", id: "x-flaky" },
        sinceMin: 6, turn: 1, labels: { "herdr.seen": "1" },
        screen: `${C.bold}>_ OpenAI Codex${C.reset} ${C.dim}(research preview)${C.reset}\r\n\r\n${C.purple}user${C.reset}\r\nfix the flaky checkout test\r\n\r\n${C.purple}codex${C.reset}\r\nLooking at test/checkout.spec.ts…\r\n`,
      }),
      agent("t3", "claude-code", "/home/me/code/api", "idle", { session: { agent: "claude", id: "c-audit" },
        sinceMin: 14, turn: 4, labels: { "herdr.seen": "3", "herdr.pinned": "1" },
        screen: claudeScreen("/home/me/code/api", "write the migration for the audit table", ["Write migrations/0042_audit.sql", "Bash npm run migrate (ok)"], `${C.green}⏺${C.reset} The audit table is in. Run it on staging next?\r\n\r\n${C.gray}>${C.reset} `),
      }),
      agent("t4", "pi", "/home/me/notes", "idle", { session: { agent: "pi", id: "p-notes" },
        sinceMin: 95, turn: 2, labels: { "herdr.seen": "2" },
        screen: `${C.blue}pi${C.reset} ${C.dim}v0.9${C.reset}\r\n\r\n${C.gray}>${C.reset} summarise yesterday's notes\r\n\r\nThree threads: the billing bug, the relay deploy, and the Q1 plan.\r\n\r\n${C.gray}>${C.reset} `,
      }),
      agent("t7", "claude-code", "/home/me/code/web-wt/checkout-v2", "working", { session: { agent: "claude", id: "c-cart" }, sinceMin: 4, turn: 1, labels: { "herdr.seen": "1" }, screen: claudeScreen("/home/me/code/web-wt/checkout-v2", "port the cart to the new api", ["Read src/cart.ts"]) }),
      agent("t8", "codex", "/home/me/code/web-wt/checkout-v2-fix", "working", { session: { agent: "codex", id: "x-cart-fix" }, sinceMin: 9, turn: 1, labels: { "herdr.seen": "1", "codediff.left": "5", "codediff.total": "8" } }),
      agent("t9", "claude-code", "/home/me/code/web-wt/checkout-v2-fix-2", "idle", { sinceMin: 30, turn: 2, labels: { "herdr.seen": "2" }, screen: claudeScreen("/home/me/code/web-wt/checkout-v2-fix-2", "fix the totals", ["Edit src/totals.ts"]) }),
      agent("t10", "claude-code", "/home/me/code/payments", "working", {
        sinceMin: 1, turn: 1, labels: { "herdr.seen": "0", "herdr.space": "s-pay", "herdr.space.name": "payments", "herdr.space.parent": "s-api", "herdr.tab": "tab-pay", "herdr.fresh": "phone", keep: "true" },
        screen: claudeScreen("/home/me/code/payments", "scaffold the payments service", ["Read package.json"]),
      }),
      agent("t11", "claude-code", "/home/me/code/api-fix", "done", { session: { agent: "claude", id: "c-login" }, sinceMin: 12, turn: 2, labels: { "herdr.seen": "1", "herdr.link.preview": "http://localhost:3000/login", "herdr.watch": "1", "notify.done": "1:1", "notify.cmd": "npm test" }, screen: claudeScreen("/home/me/code/api-fix", "fix the login redirect", ["Edit src/login.ts"], `${C.green}⏺${C.reset} Redirect fixed, tests pass.\r\n\r\n${C.gray}>${C.reset} `) }),
      agent("t12", "claude-code", "/home/me/code/api", "idle", { session: { agent: "claude", id: "c-open-1" }, sinceMin: 50, turn: 3, labels: { "herdr.seen": "3", "claude.transcript": "/home/me/.claude/projects/api/abc.jsonl" }, screen: claudeScreen("/home/me/code/api", "add the tree endpoint", ["Write src/tree.ts"]) }),
      plain("t5", "server", "/home/me/code/web", "npm run dev", serverScreen()),
      // A watched command that finished fine (Inbox: Done) next to t11's failed one (Needs you).
      { ...plain("t6", "shell", "/home/me/code/api", "bash", `${shellPrompt("~/code/api")}git status\r\nOn branch main\r\nnothing to commit, working tree clean\r\n${shellPrompt("~/code/api")}`), labels: { "herdr.watch": "1", "notify.done": "1:0", "notify.cmd": "just build" } },
    ],
    spaces: [
      { id: "s-api", name: "api", folder: "/home/me/code/api", tabs: [
        { id: "c1", name: "agents", root: { id: "r1", type: "row", children: [block("p1", "t1"), block("p2", "t3"), block("p11", "t11"), block("p12", "t12")] } },
        { id: "c2", name: "shell", root: block("p6", "t6") },
      ] },
      { id: "s-web", name: "web", folder: "/home/me/code/web", tabs: [
        { id: "c3", name: "work", root: { id: "r3", type: "column", children: [block("p3", "t2"), block("p5", "t5"), webBlock("w1", "http://localhost:5173/")] } },
      ] },
      { id: "s-notes", name: "notes", folder: "/home/me/notes", tabs: [{ id: "c4", name: "", root: block("p4", "t4") }] },
      { id: "s-web-1", name: "checkout-v2", folder: "/home/me/code/web-wt/checkout-v2", tabs: [{ id: "c5", name: "", root: block("p7", "t7") }] },
      { id: "s-web-2", name: "checkout-v2-fix", folder: "/home/me/code/web-wt/checkout-v2-fix", tabs: [{ id: "c6", name: "", root: block("p8", "t8") }] },
      { id: "s-web-3", name: "checkout-v2-fix-2", folder: "/home/me/code/web-wt/checkout-v2-fix-2", tabs: [{ id: "c7", name: "", root: block("p9", "t9") }] },
    ],
    docs: { "herdr.space-meta": demoMeta(), "herdr.pull-requests": demoPrs(), "herdr.conversations": demoConversations() },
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
    docs: { "herdr.pull-requests": demoPrs() },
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

/** The demo's host: which fake core makes a space for each machine name the phone knows. */
const HOST_OF: Record<string, string> = { studio: "127.0.0.1", vps: "vps.example.net", mac: "mac-mini.local" };
/** The fake core of a host (tests look at what the demo host made). */
export const demoCore = coreFor;

setDemoSpawn(({ machine, ...o }) => coreFor(HOST_OF[machine ?? "studio"] ?? "127.0.0.1").spawnSpace(o));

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
  // The default demo is already paired with its computer (the host data stream fills the tree); `nohost` and
  // `onboard` are not, so the tree gets its branches from here instead.
  const prepaired = !onboard && !q.has("nohost");
  const pairing = new PairingStore(localStorage, PAIR_KEY);
  if (prepaired && !pairing.paired) {
    pairing.set({ token: "demo-prepaired", device: { name: "iphone", fingerprint: "SHA256:demo" }, computer: "studio", pairedAt: new Date().toISOString(), excluded: [] });
  }
  if (!prepaired) gitSource.value = {
    space: (id) => (DEMO_BRANCH[id] ? { repo: "acme/app", branch: DEMO_BRANCH[id], linked: id.startsWith("s-web-") } : null),
    agent: (address) => (DEMO_BRANCH[address] ? { repo: "acme/app", branch: DEMO_BRANCH[address] } : null),
  };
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
      machines: () => (prepaired && pairing.paired ? [] : hostMachines),
      excluded: () => [],
      noHost: q.has("nohost"),
      dataDown: q.has("datadown"),
      web: { down: q.has("webdown"), error: Number(q.get("weberr")) || undefined },
    })),
    pairing,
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
      // A Claude agent with an open question opens its conversation on the ask, as the host's payload does.
      ? { t: `${row.program} · ${row.place} needs you`, b: row.title, u: row.program === "claude" ? `/#/c/${encodeURIComponent(machine)}/${encodeURIComponent(row.address)}${machine === "vps" && row.address === "t1" ? "?ask=ask1" : ""}` : `/#/t/${encodeURIComponent(machine)}/${encodeURIComponent(row.address)}` }
      : { t: "Herdr test", b: "Notifications work.", u: "/#/" });
  };
  return services;
}
