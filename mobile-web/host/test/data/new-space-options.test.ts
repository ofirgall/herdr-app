import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newSpaceOptionsFeature } from "../../src/data/new-space-options.ts";
import type { CommandRunner } from "../../src/runner.ts";
import { emptyMachine, tmpDir } from "../helpers.ts";
import { dataHost } from "./helpers.ts";
import { scriptedRunner, TOOLS } from "./project-helpers.ts";

const found = (...cmds: string[]) => cmds.map((c) => `herdr-has:${c}\n`).join("") + "\nherdr-check-complete\n";
const REPOS = JSON.stringify([{ id: "r1", name: "app", path: "/w/app", is_git: true, default_branch: "main", branch: "main", last_accessed: null, sessions: 1 }]);

/** A runner that also answers the installed-agent check (any shell, or sh). */
function runnerWith(installed: string[], table: Record<string, any> = {}) {
  const base = scriptedRunner({ ...TOOLS, ...table });
  const run = (async (cmd, args, o) => {
    if (args.some((a) => a.includes("herdr-check-complete"))) { base.calls.push([cmd, ...args].join(" ")); return { code: 0, stdout: found(...installed), stderr: "" }; }
    return base(cmd, args, o);
  }) as CommandRunner & { calls: string[] };
  run.calls = base.calls;
  return run;
}

function appHome(files: Record<string, unknown> = {}) {
  const dir = tmpDir("app-");
  mkdirSync(dir, { recursive: true });
  for (const [n, v] of Object.entries(files)) writeFileSync(join(dir, n), JSON.stringify(v));
  return dir;
}

const NOW = new Date(2026, 11, 17, 12).getTime(); // 17 Dec 2026, local time

const host = (o: { files?: Record<string, unknown>; installed?: string[]; table?: Record<string, any>; machine?: any; scripts?: any; env?: NodeJS.ProcessEnv }) => {
  const home = appHome(o.files);
  return dataHost({
    runner: runnerWith(o.installed ?? ["claude", "codex"], o.table), machine: o.machine, scripts: o.scripts, env: o.env,
    features: [(ctx) => newSpaceOptionsFeature(ctx, { appHome: home, now: () => NOW })],
  });
};

describe("GET /api/new-space/options", () => {
  it("needs a token", async () => {
    const h = await host({});
    expect((await h.get("/api/new-space/options", null)).status).toBe(401);
  });

  it("without on_new_space the first installed agent is the default tile and takes a task; Terminal takes none", async () => {
    const h = await host({ installed: ["codex", "claude"] });
    const { status, json } = await h.get("/api/new-space/options");
    expect(status).toBe(200);
    expect(json.tiles.map((t: any) => t.key)).toEqual(["claude", "terminal", "codex"]);
    expect(json.tiles[0]).toMatchObject({ tag: "default", takesTask: true, argv: ["claude"] });
    expect(json.tiles.find((t: any) => t.key === "terminal")).toMatchObject({ takesTask: false, argv: null });
    expect(json.tiles.find((t: any) => t.key === "codex").argv).toEqual(["codex", "--no-daemon"]);
  });

  it("on_new_space naming an agent: the first tile is that command, tagged default, and takes a first message", async () => {
    const h = await host({ files: { "settings.json": { on_new_space: "claude" } } });
    const { json } = await h.get("/api/new-space/options");
    expect(json.tiles[0]).toMatchObject({ key: "default", name: "Claude", tag: "default", takesTask: true, taskArgv: ["claude"], argv: null });
    expect(json.tiles.map((t: any) => t.key)).toEqual(["default", "terminal", "codex"]); // claude is not offered twice
    expect(json.tiles[1].argv).toEqual([expect.any(String)]); // a plain shell, as a bare space would run on_new_space
  });

  it("on_new_space that is not an agent line: a default tile with no first message", async () => {
    const h = await host({ files: { "settings.json": { on_new_space: "ai" } } });
    expect((await h.get("/api/new-space/options")).json.tiles[0]).toMatchObject({ key: "default", name: "AI", takesTask: false });
  });

  it("the person's programs.json adds an agent that is installed", async () => {
    const h = await host({ installed: ["myagent"], files: { "programs.json": { programs: { mine: { name: "Mine", run: ["myagent", "--go"], icon: "x.svg" } } } } });
    const { json } = await h.get("/api/new-space/options");
    expect(json.tiles[0]).toMatchObject({ key: "mine", name: "Mine", argv: ["myagent", "--go"] });
  });

  it("an unreadable settings.json counts as nothing set", async () => {
    const dir = appHome();
    writeFileSync(join(dir, "settings.json"), "{ not json");
    const h = await dataHost({ runner: runnerWith(["claude"]), features: [(ctx) => newSpaceOptionsFeature(ctx, { appHome: dir })] });
    expect((await h.get("/api/new-space/options")).json.tiles[0].key).toBe("claude");
  });

  it("cards merge ez's repos with the open spaces' folders; ez true; suggestedBranch is wip-MMDD", async () => {
    const h = await host({
      table: { "ez --no-color repo list --json --sort lru": REPOS },
      machine: { ...emptyMachine(), spaces: [{ id: "s1", name: "a", folder: "/w/app", tabs: [] }, { id: "s2", name: "b", folder: "/w/other", tabs: [] }] },
    });
    const { json } = await h.get("/api/new-space/options");
    expect(json.ez).toBe(true);
    expect(json.suggestedBranch).toBe("wip-1217");
    expect(json.cards).toEqual([
      expect.objectContaining({ path: "/w/app", name: "app", repo: "r1", tags: ["open"] }),
      expect.objectContaining({ path: "/w/other", name: "other", repo: null, tags: ["open"] }),
    ]);
  });

  it("ez missing: ez false and the cards come from open spaces and home", async () => {
    const { "ez --version": _x, ...noEz } = TOOLS;
    const home = appHome();
    const runner = runnerWith(["claude"]);
    const base = scriptedRunner(noEz);
    const h = await dataHost({ runner: ((c: string, a: string[], o: any) => (a.some((x) => x.includes("herdr-check-complete")) ? runner(c, a, o) : base(c, a, o))) as CommandRunner, features: [(ctx) => newSpaceOptionsFeature(ctx, { appHome: home })], env: { HOME: "/home/me" } });
    const { json } = await h.get("/api/new-space/options");
    expect(json.ez).toBe(false);
    expect(json.cards).toEqual([expect.objectContaining({ path: "/home/me", name: "~" })]);
  });

  it("a remote machine: its own installed agents, open spaces only, ez false, no on_new_space", async () => {
    const h = await host({
      files: { "settings.json": { on_new_space: "claude" } },
      table: { "ez --no-color repo list --json --sort lru": REPOS },
      machine: { ...emptyMachine(), spaces: [{ id: "s1", name: "a", folder: "/w/app", tabs: [] }], remotes: [{ name: "devbox", state: "connected", installed: [], spaces: [{ id: "s9", name: "r", folder: "/home/dev/proj", tabs: [] }] }] },
      scripts: {
        "machine.exec": ({ argv }: { argv: string[] }) => (argv.join(" ").includes("herdr-check-complete") ? found("codex") : { code: 127, stderr: "not found" }),
        "file.read": () => "",
      },
    });
    const { status, json } = await h.get("/api/new-space/options?machine=devbox");
    expect(status).toBe(200);
    expect(json.ez).toBe(false);
    expect(json.tiles.map((t: any) => t.key)).toEqual(["codex", "terminal"]);
    expect(json.tiles[0].tip).toMatch(/devbox/);
    expect(json.cards.map((c: any) => c.path)).toEqual(["/home/dev/proj"]);
    expect(json.cards[0].tags).toEqual(["open"]);
    expect(h.core.callsOf("machine.exec").some((c) => c.on === "devbox" && c.argv.join(" ").includes("herdr-check-complete"))).toBe(true);
    expect(h.runner.calls!.some((c) => c.startsWith("ez --no-color repo list"))).toBe(false);
  });

  it("an unknown machine is 404", async () => {
    const h = await host({});
    expect((await h.get("/api/new-space/options?machine=nope")).status).toBe(404);
  });
});

describe("GET /api/new-space/options: recent folders", () => {
  const view = { recent: [{ name: "web", folder: "/w/web" }, { name: "app", folder: "/w/app" }, { name: "bad", folder: "relative" }] };

  it("this computer: the desktop's view.json recent spaces become cards (open ones and repos keep their own)", async () => {
    const h = await host({
      files: { "view.json": view },
      table: { "ez --no-color repo list --json --sort lru": REPOS },
      machine: { ...emptyMachine(), spaces: [{ id: "s1", name: "a", folder: "/w/app", tabs: [] }] },
    });
    const { json } = await h.get("/api/new-space/options");
    expect(json.cards.map((c: any) => c.path)).toEqual(["/w/app", "/w/web"]);
    expect(json.cards[0]).toMatchObject({ repo: "r1", tags: ["open"] });
    expect(json.cards[1]).toMatchObject({ name: "web", repo: null });
    expect(json.cards[1].tags).not.toContain("open");
  });

  it("a missing, unreadable or odd view.json is tolerated", async () => {
    for (const files of [{}, { "view.json": { recent: "nope" } }, { "view.json": [] }]) {
      const h = await host({ files, machine: { ...emptyMachine(), spaces: [{ id: "s1", name: "a", folder: "/w/app", tabs: [] }] } });
      const r = await h.get("/api/new-space/options");
      expect(r.status).toBe(200);
      expect(r.json.cards.map((c: any) => c.path).slice(0, 1)).toEqual(["/w/app"]);
      expect(r.json.cards.map((c: any) => c.path)).not.toContain("/w/web");
    }
    const dir = appHome();
    writeFileSync(join(dir, "view.json"), "{ not json");
    const h = await dataHost({ runner: runnerWith(["claude"]), features: [(ctx) => newSpaceOptionsFeature(ctx, { appHome: dir })], env: { HOME: "/home/me" } });
    expect((await h.get("/api/new-space/options")).status).toBe(200);
  });

  it("a remote machine: its view.json is read with file.read {on} from that machine's home", async () => {
    const h = await host({
      machine: { ...emptyMachine(), remotes: [{ name: "devbox", state: "connected", installed: [], spaces: [{ id: "s9", name: "r", folder: "/home/dev/proj", tabs: [] }] }] },
      scripts: {
        "machine.exec": ({ argv }: { argv: string[] }) => (argv.join(" ").includes("herdr-check-complete") ? found("codex") : "/home/dev\n/home/dev/.local/state\n"),
        "file.read": ({ path }: { path: string }) => { if (path === "/home/dev/.config/herdr-app/view.json") return JSON.stringify({ recent: [{ name: "old", folder: "/home/dev/old" }] }); throw new Error("no such file"); },
      },
    });
    const { json } = await h.get("/api/new-space/options?machine=devbox");
    expect(json.cards.map((c: any) => c.path)).toEqual(["/home/dev/proj", "/home/dev/old", "/home/dev"]); // home last: ez listed nothing
    expect(h.core.callsOf("file.read")).toEqual([{ path: "/home/dev/.config/herdr-app/view.json", on: "devbox" }]);
    expect(h.runner.calls!.some((c) => c.includes("view.json"))).toBe(false);
  });

  it("a remote machine without a view.json: open spaces only", async () => {
    const h = await host({
      machine: { ...emptyMachine(), remotes: [{ name: "devbox", state: "connected", installed: [], spaces: [{ id: "s9", name: "r", folder: "/home/dev/proj", tabs: [] }] }] },
      scripts: { "machine.exec": ({ argv }: { argv: string[] }) => (argv.join(" ").includes("herdr-check-complete") ? found("codex") : "/home/dev\n/home/dev/.local/state\n"), "file.read": () => { throw new Error("no such file"); } },
    });
    expect((await h.get("/api/new-space/options?machine=devbox")).json.cards.map((c: any) => c.path)).toEqual(["/home/dev/proj", "/home/dev"]);
  });
});
