import { hostname } from "node:os";
import * as webpush from "web-push";
import type { State, StateFile } from "../state.ts";

export interface Vapid {
  publicKey: string;
  privateKey: string;
  subject: string;
  createdAt: number;
}

/** The part of settings.json push reads. Both keys are optional. */
export interface PushSettings {
  /** `mailto:` or `https:` contact for the push services. */
  pushSubject?: string;
  /** Wait before a push is sent, default 10000 ms. */
  graceMs?: number;
  /** Hold pushes while this computer had input in the last `awayMs` ms (0: always send). */
  awayMs?: number;
}

export const DEFAULT_GRACE_MS = 10_000;
export const DEFAULT_AWAY_MS = 60_000;

/**
 * Apple's push service refuses a JWT whose subject is a mailto on a name that is not public
 * (`…@Mac.local`, `…@localhost`) with 403 BadJwtToken, so such a subject gives way to the host's https URL.
 */
export const localSubject = (s: string): boolean => {
  const m = /^mailto:[^@]+@(.+)$/i.exec(s);
  if (!m) return false;
  const domain = m[1]!.toLowerCase();
  return !domain.includes(".") || /\.(local|localhost|lan|internal|home\.arpa)$/.test(domain);
};

export const validSubject = (s: unknown): s is string => typeof s === "string" && /^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/.test(s);

function validate(raw: unknown): Vapid {
  const v = raw as Partial<Vapid> | null;
  if (!v || typeof v.publicKey !== "string" || typeof v.privateKey !== "string" || typeof v.subject !== "string") throw new Error("expected {publicKey, privateKey, subject}");
  return { publicKey: v.publicKey, privateKey: v.privateKey, subject: v.subject, createdAt: typeof v.createdAt === "number" ? v.createdAt : 0 };
}

/** The VAPID key pair in vapid.json: made once, replaced only on request. */
export class VapidKeys {
  private file: StateFile<Vapid | null>;
  private settings: StateFile<PushSettings>;

  constructor(state: State, private host: string = hostname(), private now: () => number = Date.now, private url: () => string | null = () => null) {
    this.file = state.file<Vapid | null>("vapid.json", { default: () => null, validate });
    this.settings = state.file<PushSettings>("settings.json", { default: () => ({}), validate: (raw) => (raw && typeof raw === "object" ? (raw as PushSettings) : {}) });
  }

  /** The settings.json values push uses (an unreadable file counts as empty here). */
  pushSettings(): PushSettings {
    try { return this.settings.load(); } catch { return {}; }
  }

  private fresh(): Vapid {
    const k = webpush.generateVAPIDKeys();
    return { publicKey: k.publicKey, privateKey: k.privateKey, subject: `mailto:herdr-mobile@${this.host}`, createdAt: this.now() };
  }

  /** Loads vapid.json, making it on the first call. Throws StateError when it is corrupt. */
  get(): Vapid {
    const saved = this.file.load();
    if (saved) return saved;
    const v = this.fresh();
    this.file.save(v);
    return v;
  }

  /** What goes to web-push: settings.json's subject wins over the saved one. */
  details(): { subject: string; publicKey: string; privateKey: string } {
    const v = this.get();
    const s = this.pushSettings().pushSubject;
    const url = this.url();
    const subject = validSubject(s) ? s : localSubject(v.subject) && url?.startsWith("https://") ? url : v.subject;
    return { subject, publicKey: v.publicKey, privateKey: v.privateKey };
  }

  /** `push-keys --force`: a new pair. The caller drops the subscriptions. */
  regenerate(): Vapid {
    const v = this.fresh();
    this.file.save(v);
    return v;
  }

  setSubject(subject: string): Vapid {
    if (!validSubject(subject)) throw new Error("the subject must be mailto:name@host or an https:// URL");
    const v = { ...this.get(), subject };
    this.file.save(v);
    return v;
  }
}
