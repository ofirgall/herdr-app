/**
 * Plumbing the action endpoints share (design D5, spec host-actions):
 *  - strict body validation (400 on unknown fields),
 *  - `requestId` dedupe per device for 10 minutes,
 *  - the adoption labels (docs/labels.md, "Placing a terminal from another client"),
 *  - `runTerminal`: `terminal.run` with `keep: true`,
 *  - reading where a terminal / folder sits in a machine's layout (read only: never `doc.set`),
 *  - the tile -> command step the agent action shares with new-space.
 *
 * Nothing here sets `herdr.placed`, writes a document, or asks for focus.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_COMMANDS, cwdOf, launchArgv, readLayout, type Layout, type TerminalRecord } from "../../../../app/src/core";
import type { Host } from "../../host.ts";
import { HttpError, type ApiRequest } from "../../router.ts";
import { adoptionLabels, newAdoptionId, newSpace, worktrees } from "../conventions.ts";
import type { DataContext } from "../features.ts";

export const SEEN_LABEL = "herdr.seen";
export const SPACE_LABEL = "herdr.space";
export const DEDUPE_MS = 10 * 60 * 1000;
const NO_TASK = "This choice can't take a first message. Pick an agent, or clear the message.";

// ------------------------------------------------------------------ body validation

export interface BodySpec {
  required?: string[];
  optional?: string[];
}

/**
 * A request body of named string fields. Unknown fields, a body that is not an object, a missing
 * required field or a field that is not a string answer 400, before anything runs. `null` and `""`
 * for an optional field mean absent.
 */
export function parseBody(body: unknown, spec: BodySpec): Record<string, string> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "The request body must be a JSON object.");
  const required = spec.required ?? [];
  const allowed = new Set([...required, ...(spec.optional ?? [])]);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (!allowed.has(k)) throw new HttpError(400, `Unknown field "${k}".`);
    if (v === null || v === undefined || (v === "" && !required.includes(k))) continue;
    if (typeof v !== "string") throw new HttpError(400, `"${k}" must be a string.`);
    out[k] = v;
  }
  for (const k of required) if (!out[k]) throw new HttpError(400, `"${k}" is required.`);
  return out;
}

// ------------------------------------------------------------------ the shared state

export type Tile = {
  key: string; name?: string; argv: string[] | null; takesTask: boolean; taskArgv: string[] | null; [k: string]: unknown;
};
/** The tiles a machine can start (what `new-space.tiles` makes of its agents). */
export type TileSource = (machine: string | undefined) => Promise<Tile[]>;

export interface Actions {
  /**
   * Runs `fn` once per `(deviceId, requestId)` within 10 minutes. A retry gets the first call's
   * result (also while it still runs); a failed call is forgotten, so a retry runs again.
   */
  once<T>(req: ApiRequest, requestId: string, fn: () => Promise<T>): Promise<T>;
  /** `terminal.run` with `keep: true`; the address as the core names it (`devbox/t4` on a remote machine). */
  runTerminal(o: RunTerminal): Promise<string>;
  /** A live terminal by address (`t3`, or `devbox/t3`), with `machine` as the request named it. */
  terminal(machine: string | undefined, address: string): Promise<Located>;
  /** The id of the space of `machine`'s layout that already shows `folder`, else null. */
  spaceShowing(machine: string | undefined, folder: string): Promise<string | null>;
  /** The tile `key` of `machine` (400 when there is none). */
  tile(machine: string | undefined, key: string): Promise<Tile>;
  setTileSource(source: TileSource): void;
}

export interface RunTerminal {
  argv: string[];
  cwd?: string;
  labels: Record<string, string>;
  env?: Record<string, string>;
  /** A machine name; absent or this computer's own runs here (no `on`). */
  machine?: string;
}

export interface Located {
  /** The machine the request named, resolved: undefined for this computer. */
  on: string | undefined;
  /** The core's address (`t3`, `devbox/t3`). */
  address: string;
  record: TerminalRecord;
  /** The terminal's space: its `herdr.space` label, else the layout space showing it; null when neither. */
  space: string | null;
  /** The space's folder in the layout, when it is there. */
  folder: string | null;
  /** The tab's name in the layout, when it is there. */
  tabName: string | null;
}

const registry = new WeakMap<Host, Actions>();

/** The one `Actions` of a host (shared by every action feature, so the dedupe map is too). */
export function actionsOf(ctx: DataContext): Actions {
  let a = registry.get(ctx.host);
  if (!a) { a = makeActions(ctx); registry.set(ctx.host, a); }
  return a;
}

const qualified = (address: string, on: string | undefined): string => (on && !address.startsWith(`${on}/`) ? `${on}/${address}` : address);
const localId = (address: string, on: string | undefined): string => (on && address.startsWith(`${on}/`) ? address.slice(on.length + 1) : address);

function makeActions(ctx: DataContext): Actions {
  const { host, exec } = ctx;
  const seen = new Map<string, { at: number; result: Promise<unknown> }>();
  let source: TileSource = builtinTiles(ctx);

  const live = (): readonly TerminalRecord[] => host.core.lines?.live() ?? [];

  async function layoutOf(on: string | undefined): Promise<Layout | null> {
    try { return await readLayout(host.core, on ?? null); } catch { return null; }
  }

  return {
    once(req, requestId, fn) {
      const now = Date.now();
      for (const [k, v] of seen) if (now - v.at >= DEDUPE_MS) seen.delete(k);
      const key = `${req.device?.id ?? ""}\u0000${requestId}`;
      const hit = seen.get(key);
      if (hit) return hit.result as Promise<never>;
      const result = fn();
      seen.set(key, { at: now, result });
      result.catch(() => { if (seen.get(key)?.result === result) seen.delete(key); });
      return result;
    },

    async runTerminal(o) {
      const on = await exec.resolve(o.machine);
      const env = { TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "herdr", ...(o.env ?? {}) };
      let r: { address?: unknown };
      try {
        r = await host.core.call("terminal.run", { argv: o.argv, cwd: o.cwd ?? null, env, labels: o.labels, keep: true, display: {}, ...(on ? { on } : {}) });
      } catch (e) {
        const msg = (e as Error).message;
        throw new HttpError(/not connected|lost the core|no reply/i.test(msg) ? 503 : 400, msg);
      }
      if (typeof r?.address !== "string") throw new HttpError(502, "The core started no terminal.");
      return qualified(r.address, on);
    },

    async terminal(machine, address) {
      const on = await exec.resolve(machine);
      const addr = qualified(address, on);
      const record = live().find((t) => t.address === addr);
      if (!record) throw new HttpError(404, `No terminal ${addr}`);
      const layout = await layoutOf(on);
      const local = localId(addr, on);
      const shown = layout?.spaces.flatMap((s) => s.tabs.filter((t) => t.terminals.includes(local)).map((tab) => ({ s, tab })))[0];
      const space = record.labels?.[SPACE_LABEL] || shown?.s.id || null;
      const own = space ? layout?.spaces.find((s) => s.id === space) : undefined;
      const folder = own?.folder || null;
      const tabName = shown?.tab.name || null;
      return { on, address: addr, record, space, folder, tabName };
    },

    async spaceShowing(machine, folder) {
      const on = await exec.resolve(machine);
      const layout = await layoutOf(on);
      if (!layout) return null;
      const records = live();
      const spaces = layout.spaces.map((s) => ({ ...s, machine: on ?? null }));
      const panes = layout.spaces.flatMap((s) => s.tabs.flatMap((t) => t.terminals.map((term) => {
        const rec = records.find((r) => r.address === qualified(term, on));
        return { tab: t.id, terminal: term, cwd: rec ? cwdOf(rec) : "" };
      })));
      return worktrees.spaceOf(folder, [{ path: folder }], on ?? null, spaces, panes)?.id ?? null;
    },

    async tile(machine, key) {
      const on = await exec.resolve(machine);
      const t = (await source(on)).find((x) => x.key === key);
      if (!t) throw new HttpError(400, `Unknown tile "${key}".`);
      return t;
    },

    setTileSource(s) { source = s; },
  };
}

// ------------------------------------------------------------------ adoption labels

export interface Placement {
  /** The space id the terminal joins or makes. */
  space: string;
  /** The terminal's labels: adoption labels plus `herdr.seen=0`. */
  labels: Record<string, string>;
}

export interface PlaceOptions {
  /** The id of a space to join (a folder some space shows, or a terminal's space). Absent: a new space. */
  space?: string | null;
  /** Typed by the person, else left out. */
  spaceName?: string;
  tabName?: string;
  /** The space a worktree is made from. */
  parent?: string;
}

/**
 * The labels of design D5: a new space gets a fresh `herdr.space` id and `herdr.fresh=phone`; joining
 * an existing space carries no `herdr.fresh`. `herdr.tab` is always a fresh id (a new unselected tab,
 * never a split). Names and `parent` only when given. Never `herdr.placed`, never `adopt:` ids.
 */
export function place(o: PlaceOptions = {}): Placement {
  const fresh = !o.space;
  const space = o.space || newAdoptionId();
  let tab = newAdoptionId();
  while (tab === space) tab = newAdoptionId();
  const labels = adoptionLabels({
    space, tab,
    ...(o.spaceName ? { spaceName: o.spaceName } : {}),
    ...(o.tabName ? { tabName: o.tabName } : {}),
    ...(o.parent ? { parent: o.parent } : {}),
    ...(fresh ? { fresh: "phone" } : {}),
  });
  return { space, labels: { ...labels, [SEEN_LABEL]: "0" } };
}

// ------------------------------------------------------------------ tiles -> command

/** The command a tile runs with an optional first message, in the machine's login shell (as the phone's startAgent does). */
export function tileCommand(tile: Tile, task?: string): string[] {
  const text = (task ?? "").trim();
  if (text && !tile.takesTask) throw new HttpError(400, NO_TASK);
  let argv = tile.argv ?? null;
  if (text && !argv) argv = tile.taskArgv ?? null;
  if (text && !argv) throw new HttpError(400, NO_TASK);
  const command = argv ? [...argv] : tile.key === "default" && tile.line ? String(tile.line).split(/\s+/).filter(Boolean) : [];
  if (text) command.push(text);
  return launchArgv(command);
}

/**
 * The tiles of this computer and of other machines, from the agents Herdr ships (every one counted as
 * installed: the login shell reports a missing one in the terminal) and this computer's `on_new_space`.
 * The new-space options feature may replace it with its detected list (`setTileSource`).
 */
function builtinTiles(ctx: DataContext): TileSource {
  const agents = Object.entries(AGENT_COMMANDS).map(([key, run]) => ({ key, name: key.replace(/^./, (c) => c.toUpperCase()), run, installed: true, icon: null, tint: true }));
  return async (machine) => {
    const line = machine ? "" : onNewSpace(ctx.host);
    const tiles = newSpace.tiles(line, agents, machine ?? null) as Tile[];
    return tiles.map((t) => (t.key === "default" && line ? { ...t, line } : t));
  };
}

function onNewSpace(host: Host): string {
  const dir = host.env.HERDR_APP_HOME || (host.env.HOME ? join(host.env.HOME, ".config", "herdr-app") : "");
  if (!dir) return "";
  try {
    const v = (JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")) as { on_new_space?: unknown }).on_new_space;
    return typeof v === "string" ? v.trim() : "";
  } catch { return ""; }
}
