import type { State, StateFile } from "../state.ts";

export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent: string;
  createdAt: number;
  lastOkAt: number | null;
}

export interface Prefs {
  needsYou: boolean;
  finished: boolean;
  hideText: boolean;
  /** A watched command finished (herdr.watch / notify.done). */
  commandDone: boolean;
  /** An ez create job finished or failed. */
  ezJobs: boolean;
}

export const DEFAULT_PREFS: Prefs = { needsYou: true, finished: false, hideText: false, commandDone: true, ezJobs: true };

interface Data {
  subscriptions: Record<string, Subscription[]>;
  prefs: Record<string, Partial<Prefs>>;
}

const obj = (v: unknown): Record<string, any> => (v && typeof v === "object" && !Array.isArray(v) ? (v as any) : {});

function validate(raw: unknown): Data {
  const r = obj(raw);
  const subscriptions: Data["subscriptions"] = {};
  for (const [id, list] of Object.entries(obj(r.subscriptions))) {
    if (!Array.isArray(list)) throw new Error(`subscriptions of ${id} is not a list`);
    subscriptions[id] = list;
  }
  return { subscriptions, prefs: obj(r.prefs) };
}

/** subscriptions.json: Web Push subscriptions and notification preferences, per paired device. */
export class PushStore {
  private file: StateFile<Data>;
  /** The last failure per endpoint (memory only, for status). */
  readonly lastError = new Map<string, { at: number; message: string }>();

  constructor(state: State) {
    this.file = state.file<Data>("subscriptions.json", { default: () => ({ subscriptions: {}, prefs: {} }), validate });
  }

  private change(fn: (d: Data) => void): void {
    this.file.update((d) => { fn(d); return d; });
  }

  /** Stores a subscription for the device, replacing one with the same endpoint (also under another device). */
  subscribe(deviceId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, userAgent: string, now = Date.now()): void {
    this.change((d) => {
      for (const id of Object.keys(d.subscriptions)) d.subscriptions[id] = d.subscriptions[id]!.filter((s) => s.endpoint !== sub.endpoint);
      (d.subscriptions[deviceId] ??= []).push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, userAgent, createdAt: now, lastOkAt: null });
      this.prune(d);
    });
  }

  private prune(d: Data): void {
    for (const id of Object.keys(d.subscriptions)) if (!d.subscriptions[id]!.length) delete d.subscriptions[id];
  }

  /** Removes one endpoint of the device. Returns whether it was there. */
  unsubscribe(deviceId: string, endpoint: string): boolean {
    let found = false;
    this.change((d) => {
      const before = d.subscriptions[deviceId] ?? [];
      const after = before.filter((s) => s.endpoint !== endpoint);
      found = after.length !== before.length;
      d.subscriptions[deviceId] = after;
      this.prune(d);
    });
    return found;
  }

  /** The push service said the endpoint is gone (404/410). */
  deleteEndpoint(endpoint: string): void {
    this.change((d) => {
      for (const id of Object.keys(d.subscriptions)) d.subscriptions[id] = d.subscriptions[id]!.filter((s) => s.endpoint !== endpoint);
      this.prune(d);
    });
    this.lastError.delete(endpoint);
  }

  markOk(endpoint: string, now = Date.now()): void {
    this.lastError.delete(endpoint);
    this.change((d) => {
      for (const list of Object.values(d.subscriptions)) for (const s of list) if (s.endpoint === endpoint) s.lastOkAt = now;
    });
  }

  markError(endpoint: string, message: string, now = Date.now()): void {
    this.lastError.set(endpoint, { at: now, message });
  }

  subscriptions(deviceId: string): Subscription[] {
    return this.file.load().subscriptions[deviceId] ?? [];
  }

  /** Device id -> subscriptions, devices with at least one. */
  all(): { deviceId: string; subscriptions: Subscription[] }[] {
    return Object.entries(this.file.load().subscriptions).map(([deviceId, subscriptions]) => ({ deviceId, subscriptions }));
  }

  count(): number {
    return this.all().reduce((n, d) => n + d.subscriptions.length, 0);
  }

  prefs(deviceId: string): Prefs {
    const p = this.file.load().prefs[deviceId] ?? {};
    return {
      needsYou: typeof p.needsYou === "boolean" ? p.needsYou : DEFAULT_PREFS.needsYou,
      finished: typeof p.finished === "boolean" ? p.finished : DEFAULT_PREFS.finished,
      hideText: typeof p.hideText === "boolean" ? p.hideText : DEFAULT_PREFS.hideText,
      // Added later: a record stored before them reads as on, and is not rewritten.
      commandDone: typeof p.commandDone === "boolean" ? p.commandDone : DEFAULT_PREFS.commandDone,
      ezJobs: typeof p.ezJobs === "boolean" ? p.ezJobs : DEFAULT_PREFS.ezJobs,
    };
  }

  setPrefs(deviceId: string, change: Partial<Prefs>): Prefs {
    this.change((d) => { d.prefs[deviceId] = { ...this.prefsOf(d, deviceId), ...change }; });
    return this.prefs(deviceId);
  }

  private prefsOf(d: Data, id: string): Partial<Prefs> { return d.prefs[id] ?? {}; }

  /** A revoked device: its subscriptions and preferences go. */
  removeDevice = (deviceId: string): void => {
    this.change((d) => { delete d.subscriptions[deviceId]; delete d.prefs[deviceId]; });
  };

  /** `push-keys --force`: the old keys' subscriptions are useless. Preferences stay. */
  dropAllSubscriptions(): number {
    const n = this.count();
    this.change((d) => { d.subscriptions = {}; });
    this.lastError.clear();
    return n;
  }
}
