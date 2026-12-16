/**
 * Pairing on the phone: the code as typed, the pairing record (device token and the computer's
 * name), the host's machines as MachineConfigs, and merging a refreshed list into the store.
 */
import type { KeyValueStorage, MachineStore } from "../core";
import type { MachineConfig } from "../transport";
import { HostApiError, HostUnreachableError, type Excluded, type HostApi, type HostMachine, type PairedResult, type PushPrefs } from "./api";

// ---------------------------------------------------------------- the code

/** Crockford base32 without I, L, O, U (the host's alphabet). */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * What the person typed, as the field should show it: uppercase, look-alikes mapped the way the
 * host maps them (O is 0, I and L are 1), other characters dropped, a dash after four. `code` is
 * the 8 characters once complete, else null.
 */
export function formatCodeInput(raw: string): { display: string; code: string | null } {
  const chars = raw.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1").replace(/[^0-9A-Z]/g, "").slice(0, 8);
  const display = chars.length > 4 ? `${chars.slice(0, 4)}-${chars.slice(4)}` : chars;
  const code = chars.length === 8 && [...chars].every((c) => ALPHABET.includes(c)) ? chars : null;
  return { display, code };
}

// ---------------------------------------------------------------- the record

export interface PairingRecord {
  /** The device token: a bearer secret. Never log it. */
  token: string;
  device: { name: string; fingerprint: string };
  /** The paired computer's machine name (its first machine). */
  computer: string;
  pairedAt: string;
  /** Machines the computer could not hand over, with why. */
  excluded: Excluded[];
  /** The last notification prefs read from the host (for closing stale notifications offline). */
  prefs?: PushPrefs;
}

const PAIRING_KEY = "herdr.pairing.v1";

/** The pairing record in device storage. One computer per phone. */
export class PairingStore {
  private rec: PairingRecord | null = null;
  private listeners = new Set<() => void>();

  constructor(private storage: KeyValueStorage | null = (globalThis as any).localStorage ?? null, private key = PAIRING_KEY) {
    try {
      const raw = this.storage?.getItem(this.key);
      const p = raw ? JSON.parse(raw) : null;
      if (p && typeof p.token === "string" && p.token) this.rec = { excluded: [], ...p };
    } catch { /* unreadable: not paired */ }
  }

  get(): PairingRecord | null { return this.rec && { ...this.rec }; }
  get paired(): boolean { return !!this.rec; }

  set(rec: PairingRecord | null): void {
    this.rec = rec && { ...rec };
    try {
      if (rec) this.storage?.setItem(this.key, JSON.stringify(rec));
      else this.storage?.removeItem(this.key);
    } catch { /* full or private mode: keep in memory */ }
    for (const cb of [...this.listeners]) cb();
  }

  patch(p: Partial<PairingRecord>): void { if (this.rec) this.set({ ...this.rec, ...p }); }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}

// ---------------------------------------------------------------- machines

/** The id a host machine is stored under: a push URL's `<machine>` segment finds it. */
export const hostMachineId = (name: string) => `host:${name}`;

/** The relay of the host that served the app: same origin, `/ssh` (added by the SSH layer). */
export function sameOriginRelay(loc: { protocol: string; host: string } = location): string {
  return `${loc.protocol === "http:" ? "ws" : "wss"}://${loc.host}`;
}

/** The host's machines as stored configs: same-origin relay, the device token, fingerprints pinned as a set. */
export function hostConfigs(machines: HostMachine[], o: { token: string; relayUrl: string; computer: string }): MachineConfig[] {
  const seen = new Set<string>();
  const out: MachineConfig[] = [];
  for (const m of machines) {
    if (!m || typeof m.name !== "string" || !m.name || seen.has(m.name)) continue;
    seen.add(m.name);
    out.push({
      id: hostMachineId(m.name), name: m.name, host: m.host, user: m.user, port: Number(m.port) || 22,
      relayUrl: o.relayUrl, relayToken: o.token,
      hostKeyFingerprints: Array.isArray(m.fingerprints) ? m.fingerprints.filter((f) => typeof f === "string") : [],
      source: "host", hostComputer: o.computer, ...(m.note ? { note: m.note } : {}),
    });
  }
  return out;
}

const endpoint = (m: Pick<MachineConfig, "host" | "port">) => `${m.host.toLowerCase()}:${m.port}`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A refreshed host list merged into the stored machines (design: Migration Plan):
 * - a host entry wins over a hand-added machine with the same host and port (that one goes);
 * - hand-added machines that are not duplicates stay exactly as they are;
 * - host machines the host no longer lists are removed (only those with source "host");
 * - a host machine with no fingerprints from the host keeps the key the person trusted here.
 * Order is kept; new host machines go at the end. Unchanged entries keep their identity.
 */
export function mergeHostMachines(current: MachineConfig[], incoming: MachineConfig[]): MachineConfig[] {
  const byId = new Map(incoming.map((m) => [m.id, m]));
  const hostEndpoints = new Set(incoming.map(endpoint));
  const out: MachineConfig[] = [];
  const placed = new Set<string>();
  for (const m of current) {
    if (m.source === "host") {
      const next = byId.get(m.id);
      if (!next) continue; // gone from the host
      const keep = !next.hostKeyFingerprints?.length && m.hostKeyFingerprint ? { ...next, hostKeyFingerprint: m.hostKeyFingerprint } : next;
      out.push(same(keep, m) ? m : keep);
      placed.add(m.id);
    } else if (hostEndpoints.has(endpoint(m)) || byId.has(m.id)) {
      continue; // a hand-added duplicate: the host's entry wins
    } else {
      out.push(m);
    }
  }
  for (const m of incoming) if (!placed.has(m.id)) out.push(m);
  return out;
}

// ---------------------------------------------------------------- the link to the host

export type RefreshResult =
  | { ok: true; added: number; removed: number; excluded: Excluded[] }
  | { ok: false; message: string; revoked?: boolean };

/** Pairing, refresh and unpair, over the store, the pairing record and the API. */
export class HostLink {
  constructor(
    readonly api: HostApi,
    readonly pairing: PairingStore,
    private store: MachineStore,
    private relayUrl: () => string = () => sameOriginRelay(),
  ) {}

  /** Stores what a confirmed pairing returned: the token, and the machines merged into the store. */
  complete(r: PairedResult): PairingRecord {
    const computer = r.machines[0]?.name ?? "computer";
    const rec: PairingRecord = { token: r.deviceToken, device: r.device, computer, pairedAt: new Date().toISOString(), excluded: r.excluded ?? [] };
    this.pairing.set(rec);
    this.apply(r.machines, rec);
    return rec;
  }

  private apply(machines: HostMachine[], rec: PairingRecord): { added: number; removed: number } {
    const before = this.store.list();
    const merged = mergeHostMachines(before, hostConfigs(machines, { token: rec.token, relayUrl: this.relayUrl(), computer: rec.computer }));
    if (!same(merged, before)) this.store.replace(merged);
    const ids = new Set(merged.map((m) => m.id));
    const old = new Set(before.map((m) => m.id));
    return { added: merged.filter((m) => !old.has(m.id)).length, removed: before.filter((m) => !ids.has(m.id)).length };
  }

  /**
   * Pull to refresh: `GET /api/machines` and merge. The computer lists only itself: its other
   * machines are reached through its core, so host entries stored for them before go here.
   */
  async refresh(): Promise<RefreshResult> {
    return this.load(false);
  }

  /**
   * Once on app start: the same as a refresh, but quiet, and nothing changes unless the computer
   * answers with at least one machine (a phone paired before keeps working when it can't tell).
   */
  async refreshOnStart(): Promise<RefreshResult | null> {
    return this.pairing.paired ? this.load(true) : null;
  }

  private async load(needMachines: boolean): Promise<RefreshResult> {
    const rec = this.pairing.get();
    if (!rec) return { ok: false, message: "This phone isn't paired with a computer." };
    try {
      const r = await this.api.machines(rec.token);
      if (needMachines && !r.machines?.length) return { ok: false, message: `${rec.computer} listed no machines.` };
      this.pairing.patch({ excluded: r.excluded ?? [] });
      return { ok: true, ...this.apply(r.machines ?? [], { ...rec, excluded: r.excluded ?? [] }), excluded: r.excluded ?? [] };
    } catch (e) {
      if (e instanceof HostApiError && e.status === 401) return { ok: false, revoked: true, message: `${rec.computer} doesn't know this phone any more. It may have been revoked: unpair in Settings and pair again.` };
      if (e instanceof HostApiError && e.status === 503) return { ok: false, message: `herdr-core isn't answering on ${rec.computer}. Start Herdr there and try again.` };
      if (e instanceof HostUnreachableError) return { ok: false, message: `Couldn't reach ${rec.computer}.` };
      return { ok: false, message: (e as Error).message };
    }
  }

  /** Forgets the token and the computer on this phone. Hand-added machines stay. */
  unpair(): void {
    this.store.replace(this.store.list().filter((m) => m.source !== "host"));
    this.pairing.set(null);
  }
}
