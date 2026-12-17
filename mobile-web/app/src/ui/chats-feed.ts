/**
 * What the Chats tab holds between screens: per machine slot, the last `herdr.conversations` document
 * and the host's recent-chats answer (`GET /api/chats/recent`), kept after a machine goes away (shown
 * greyed) and in device storage across restarts. It reads, refreshes (fr at most once a minute per
 * machine, the document on its change events and every `DOC_POLL_MS`) and writes (compare-and-set, only
 * through `core/doc-write.ts`). The list itself is the shared model's (`model/chats.ts`).
 */
import { RECENT_DAYS } from "@herdr/agent-model/fr.js";
import { DOCS } from "@herdr/agent-model/docs.js";
import type { KeyValueStorage, MachineManager, MachineSession } from "../core";
import { writeConversations } from "../core/doc-write";
import { readConversations } from "../core/meta";
import type { HostLink } from "../host/pairing";
import type { HostData } from "../host/data";
import type { ChatRow } from "../host/api";
import { failureText } from "./past-chats";
import type { Slot, SlotCache } from "../model/chats";

export const FR_POLL_MS = 60_000;
export const DOC_POLL_MS = 20_000;
const CACHE_KEY = "herdr.chats.cache.v1";
/** Sessions kept per machine in device storage (the newest). */
const KEEP_SESSIONS = 400;

export interface FeedDeps {
  machines: MachineManager;
  host: HostLink;
  hostData: () => HostData | undefined;
  storage?: KeyValueStorage | null;
  now?: () => number;
}

export class ChatsFeed {
  private caches = new Map<string, SlotCache>();
  private listeners = new Set<() => void>();
  private busy = new Map<string, Promise<void>>();
  private now: () => number;
  /** Bumped on every change, for cheap comparisons. */
  rev = 0;

  constructor(private d: FeedDeps) {
    this.now = d.now ?? Date.now;
    try {
      const raw = d.storage?.getItem(CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object") for (const [k, v] of Object.entries(parsed)) if (v && typeof v === "object") this.caches.set(k, v as SlotCache);
    } catch { /* a bad cache is no cache */ }
  }

  get machines(): ReadonlyMap<string, SlotCache> { return this.caches; }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Replaces fields of a machine's cache and tells the screens (also how tests seed one). */
  patch(name: string, next: Partial<SlotCache>): void {
    this.caches.set(name, { doc: null, ...this.caches.get(name), ...next });
    this.rev++;
    this.save();
    for (const cb of [...this.listeners]) cb();
  }

  private save(): void {
    const { storage } = this.d;
    if (!storage) return;
    const out: Record<string, SlotCache> = {};
    for (const [k, v] of this.caches) {
      out[k] = v.recent ? { ...v, recent: { ...v.recent, sessions: v.recent.sessions.slice(0, KEEP_SESSIONS).map(lean) } } : v;
    }
    try { storage.setItem(CACHE_KEY, JSON.stringify(out)); } catch { /* full: keep in memory */ }
  }

  /** The host's name to ask fr on: `undefined` = the paired computer itself, a name, or `null` = the host can't reach it. */
  frMachine(slot: Slot): string | undefined | null {
    const data = this.d.hostData();
    if (!data || data.state.value !== "live") return null;
    const here = data.machine.value;
    if (slot.name === here || slot.name === this.d.host.pairing.get()?.computer) return undefined;
    return slot.name in data.machineTools.value ? slot.name : null;
  }

  /** The machine's name as the host knows it (for resume, peeks and previews); null when the host does not reach it. */
  hostName(slot: Slot): string | null {
    const m = this.frMachine(slot);
    return m === null ? null : m ?? this.d.hostData()?.machine.value ?? slot.name;
  }

  private session(slot: Slot): MachineSession | undefined { return this.d.machines.get(slot.sessionId); }

  /** Reads one machine's document (a failed read keeps the last). */
  async readDoc(slot: Slot): Promise<void> {
    const core = this.session(slot)?.connectedCore;
    if (!core || !slot.online) return;
    try {
      const { value } = await readConversations(core, slot.on);
      if (JSON.stringify(value) !== JSON.stringify(this.caches.get(slot.name)?.doc ?? null)) this.patch(slot.name, { doc: value });
    } catch { /* keep the last */ }
  }

  /**
   * One machine's recent chats. Skipped while fresh (`FR_POLL_MS`) unless `force` or the window widened.
   * Answers nothing for a machine the host does not reach; the note says why there is no list.
   */
  async readRecent(slot: Slot, days: number, force = false): Promise<void> {
    if (!slot.online) return;
    const machine = this.frMachine(slot);
    const token = this.d.host.pairing.get()?.token;
    if (machine === null || !token) return;
    const have = this.caches.get(slot.name)?.recent;
    if (!force && have && have.days >= days && this.now() - have.at < FR_POLL_MS) return;
    const r = await this.d.host.api.chatsRecent(token, { ...(machine ? { machine } : {}), days });
    if (r.ok) this.patch(slot.name, { recent: { sessions: r.data.sessions, lineage: r.data.lineage ?? "", repos: r.data.repos ?? {}, gone: r.data.gone ?? [], days: r.data.days ?? days, at: this.now() }, note: undefined });
    else if (this.caches.get(slot.name)?.note !== failureText(r, slot.name)) this.patch(slot.name, { note: failureText(r, slot.name) });
  }

  /** Reads documents and recent chats of every slot (each at most once at a time). */
  load(slots: readonly Slot[], days: number, force = false): Promise<void> {
    return Promise.all(slots.map((slot) => {
      const key = `${slot.name}\0${force}`;
      const run = this.busy.get(key) ?? Promise.all([this.readDoc(slot), this.readRecent(slot, days, force)]).then(() => undefined).finally(() => this.busy.delete(key));
      this.busy.set(key, run);
      return run;
    })).then(() => undefined);
  }

  /** Re-reads a core's documents when it says `herdr.conversations` changed. Returns the unsubscribe. */
  watch(slotsOf: () => readonly Slot[]): () => void {
    const offs = this.d.machines.list().map((s) => s.onDocs((names, unnamed) => {
      if (!unnamed && !names.includes(DOCS.conversations.name)) return;
      for (const slot of slotsOf()) if (slot.sessionId === s.config.id) void this.readDoc(slot);
    }));
    return () => offs.forEach((o) => o());
  }

  /**
   * One change to a machine's document (`write`: a shared `with*` writer bound to its arguments).
   * Rejects with the reason (`NewerSchemaError`, `ConflictError`, the core's error, "not connected").
   */
  async write(slot: Slot, write: (value: any) => any): Promise<void> {
    const core = this.session(slot)?.connectedCore;
    if (!core || !slot.online) throw new Error(`${slot.name} is not connected`);
    const doc = await writeConversations(core, slot.on, write, this.now());
    this.patch(slot.name, { doc });
  }
}

/** The fields of a session the model and the sheets read (keeps device storage small). */
function lean(s: ChatRow): ChatRow {
  const { snippet: _s, ...rest } = s;
  return rest as ChatRow;
}
