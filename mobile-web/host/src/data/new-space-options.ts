/**
 * New-space options (spec project-data "New-space options"): `GET /api/new-space/options?machine=<m>`
 *   -> {tiles, cards, suggestedBranch, ez}
 * What the desktop's New space dialog shows for that machine:
 *  - `tiles`: the shared `tiles()`: the `on_new_space` default from the desktop's settings.json (this computer
 *    only), Terminal, and the other installed agents; each says whether it `takesTask` (a first message);
 *  - `cards`: the shared `mergeProjects` over ez's repos (this computer, ez usable), the folders of that
 *    machine's open spaces and its recent spaces (the desktop's view.json); for a remote machine no ez repos, and `ez: false`;
 *  - `suggestedBranch`: `wip-<MMDD>`.
 * Which agents are installed is asked of the machine's own shell (as the desktop does), cached 60 s per machine;
 * the program table is the app's shipped one (`AGENTS`), with the person's programs.json entries that have a `run`
 * on top. The settings home is `$HERDR_APP_HOME`, else `$XDG_CONFIG_HOME/herdr-app`, else `~/.config/herdr-app`.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { ez, newSpace, worktrees } from "./conventions.ts";
import type { DataContext } from "./features.ts";
import { makeLayouts } from "./git.ts";
import { EzUnavailable, runEz } from "./ez.ts";

export interface AgentEntry { key: string; name: string; icon: string; tint: boolean; run: string[]; installed?: boolean }

/** The agents defaults/programs.json can start, most picked first (the app's order). */
export const AGENTS: AgentEntry[] = [
  ["claude", "Claude Code", true, ["claude"]], ["codex", "Codex", true, ["codex", "--no-daemon"]], ["pi", "Pi", false, ["pi"]],
  ["opencode", "OpenCode", false, ["opencode"]], ["cursor", "Cursor", false, ["agent"]], ["copilot", "Copilot", false, ["copilot"]],
  ["amp", "Amp", true, ["amp"]], ["gemini", "Gemini", false, ["gemini"]], ["grok", "Grok", false, ["grok"]],
  ["antigravity", "Antigravity", true, ["agy"]], ["crush", "Crush", true, ["crush"]], ["dsh-tui", "DeepSeek Harness", false, ["dsh-tui"]],
  ["goose", "goose", false, ["goose"]], ["hermes", "Hermes", false, ["hermes"]], ["kimi", "Kimi", true, ["kimi"]],
  ["kiro", "Kiro", true, ["kiro-cli"]], ["omp", "oh-my-pi", false, ["omp"]], ["pig", "PiG", true, ["pig"]], ["qoder", "Qoder", false, ["qodercli"]],
].map(([key, name, noTint, run]) => ({ key: key as string, name: name as string, icon: `icons/${key}.svg`, tint: !(noTint as boolean), run: run as string[] }));

const FIRST = ["claude", "codex", "pi", "opencode", "cursor", "copilot", "amp", "gemini", "grok"];
const CHECK_TTL_MS = 60_000;

/** The check the desktop runs: one `herdr-has:<cmd>` line per command found, then `herdr-check-complete`. */
const CHECK = `for c; do unalias -- "$c" 2>/dev/null; command -v "$c" >/dev/null 2>&1 && printf 'herdr-has:%s\\n' "$c"; done; printf '\\nherdr-check-complete\\n'`;

export interface NewSpaceOptions {
  /** The desktop's home (settings.json, programs.json). */
  appHome?: string;
  now?: () => number;
}

export function newSpaceOptionsFeature(ctx: DataContext, o: NewSpaceOptions = {}): void {
  const env = ctx.host.env;
  const userHome = env.HOME || homedir();
  const appHome = o.appHome ?? env.HERDR_APP_HOME ?? join(env.XDG_CONFIG_HOME || join(userHome, ".config"), "herdr-app");
  const now = o.now ?? Date.now;
  const layouts = makeLayouts(ctx);
  const checks = new Map<string, { at: number; found: Promise<Set<string>> }>();

  const readJson = (name: string): any => { try { return JSON.parse(readFileSync(join(appHome, name), "utf8")); } catch { return null; } };

  /** The programs this app can start: the shipped table, with the person's `programs.json` on top. */
  function table(): AgentEntry[] {
    const byKey = new Map(AGENTS.map((a) => [a.key, { ...a }]));
    const mine = readJson("programs.json")?.programs;
    if (mine && typeof mine === "object") {
      for (const [key, v] of Object.entries<any>(mine)) {
        if (!v || typeof v !== "object" || !Array.isArray(v.run) || !v.run.length || !v.run.every((x: unknown) => typeof x === "string")) continue;
        const base = byKey.get(key);
        byKey.set(key, { key, name: typeof v.name === "string" ? v.name : base?.name ?? key, icon: typeof v.icon === "string" ? v.icon : base?.icon ?? "", tint: typeof v.tint === "boolean" ? v.tint : base?.tint ?? true, run: v.run });
      }
    }
    return [...byKey.values()].sort((a, b) => (FIRST.includes(a.key) ? FIRST.indexOf(a.key) : FIRST.length) - (FIRST.includes(b.key) ? FIRST.indexOf(b.key) : FIRST.length) || a.key.localeCompare(b.key));
  }

  /** Which of `commands` this machine's shell can start. */
  function installed(machine: string | undefined, commands: string[]): Promise<Set<string>> {
    const key = `${machine ?? ""}\u0000${commands.join(" ")}`;
    const hit = checks.get(key);
    if (hit && now() - hit.at < CHECK_TTL_MS) return hit.found;
    const run = async (argv: string[]) => ctx.exec.exec(argv, { ...(machine ? { machine } : {}), timeoutMs: 30_000 });
    const parse = (out: string): Set<string> | null => {
      if (!out.split("\n").some((l) => l.trim() === "herdr-check-complete")) return null;
      return new Set(out.split("herdr-has:").slice(1).map((s) => s.split(/\s+/)[0]!));
    };
    const found = (async () => {
      const shell = machine ? "" : env.SHELL || "";
      // The shell agents start in (a login + interactive one, so the PATH matches the person's terminal), else plain sh.
      const viaShell = machine
        ? ["sh", "-c", 'exec "${SHELL:-/bin/sh}" -lic "$@"', "sh", CHECK, "sh", ...commands]
        : [shell, process.platform === "darwin" ? "-lic" : "-ic", CHECK, "sh", ...commands];
      const first = shell || machine ? parse((await run(viaShell)).stdout) : null;
      if (first) return first;
      return parse((await run(["sh", "-c", CHECK, "sh", ...commands])).stdout) ?? new Set<string>();
    })();
    checks.set(key, { at: now(), found });
    return found;
  }

  /**
   * Recently closed spaces' folders from the desktop's `view.json` (`recent: [{name, folder}]`, most recent first):
   * this computer's from `<app home>/view.json`, a remote machine's from `<its home>/.config/herdr-app/view.json`
   * through `file.read {on}`. A missing or unreadable file means none.
   */
  async function recentFolders(machine: string | undefined, home: string): Promise<string[]> {
    let text: string | null = null;
    try {
      if (machine) text = home ? await ctx.exec.readRemoteFile(machine, `${home.replace(/\/+$/, "")}/.config/herdr-app/view.json`) : null;
      else text = readFileSync(join(appHome, "view.json"), "utf8");
    } catch { return []; }
    if (!text) return [];
    try {
      const recent = JSON.parse(text)?.recent;
      if (!Array.isArray(recent)) return [];
      return recent.map((r: any) => (typeof r?.folder === "string" ? r.folder : "")).filter((f: string) => f.startsWith("/"));
    } catch { return []; }
  }

  ctx.addRoute("GET", "/api/new-space/options", async (req) => {
    const machine = await ctx.exec.resolve(req.query.get("machine"));
    const list = table();
    const have = await installed(machine, [...new Set(list.map((a) => a.run[0]!))]);
    const agents = list.map((a) => ({ ...a, installed: have.has(a.run[0]!) }));

    const line = readJson("settings.json")?.on_new_space;
    const onNewSpace = machine || typeof line !== "string" ? "" : line;
    const shell = basename(env.SHELL || "zsh") || "zsh";
    const tiles = newSpace.tiles(onNewSpace, agents, machine ?? null, shell);

    const home = machine ? ((await ctx.tools.machine(machine).catch(() => null))?.home ?? "") : userHome;
    let spaces: string[] = [];
    try {
      const view = await layouts.read(machine);
      spaces = view.spaces.map((s) => worktrees.place(s as never, view.panes) ?? s.folder).filter(Boolean);
    } catch { /* the core is away: no open spaces */ }

    let repos: ReturnType<typeof ez.parseRepos> = [];
    let ezOk = false;
    if (!machine) {
      try {
        const r = await runEz(ctx, ez.repoArgs());
        ezOk = true;
        if (r.code === 0) repos = ez.parseRepos(r.stdout);
      } catch (e) {
        if (!(e instanceof EzUnavailable)) throw e;
      }
    }
    const recent = await recentFolders(machine, home);
    const cards = newSpace.mergeProjects({ spaces, recent, repos: [...repos], home });
    return { tiles, cards, suggestedBranch: newSpace.suggestBranch(new Date(now()), []), ez: ezOk };
  });
}
