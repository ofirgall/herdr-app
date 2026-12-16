/** Pairing codes: 8 Crockford base32 characters, stored only as a hash, single use, expiring, rate limited. */
import { createHash, randomInt, timingSafeEqual } from "node:crypto";

/** Crockford base32 without I, L, O, U. */
export const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const CODE_LENGTH = 8;
export const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_MISSES = 5;

/** `ABCD1234` -> `ABCD-1234`. */
export const formatCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`;

/** What a person or phone typed -> the canonical 8 characters, or null when it cannot be a code. Case, dashes and spaces are ignored; O is 0, I and L are 1. */
export function normalizeCode(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 64) return null;
  const c = input.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return c.length === CODE_LENGTH && [...c].every((ch) => ALPHABET.includes(ch)) ? c : null;
}

export function randomCode(): string {
  let s = "";
  for (let i = 0; i < CODE_LENGTH; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

const hash = (code: string): Buffer => createHash("sha256").update(code).digest();

export type WindowEnd = { kind: "request"; value: unknown } | { kind: "expired" } | { kind: "locked" } | { kind: "cancelled" };

export type CheckResult =
  | { ok: true; window: PairingWindow }
  /** `none`: no window was ever opened; `wrong`: counted as a miss. */
  | { ok: false; reason: "invalid" | "none" | "wrong" | "expired" | "used" | "locked" };

export interface CodesOptions {
  now?: () => number;
  ttlMs?: number;
  maxMisses?: number;
  random?: () => string;
}

/** One open pairing window. `ended` settles once: a request arrived, it expired, it was locked or cancelled. */
export class PairingWindow {
  readonly expiresAt: number;
  readonly ended: Promise<WindowEnd>;
  used = false;
  misses = 0;
  locked = false;
  private settle!: (e: WindowEnd) => void;
  private settled = false;
  private timer: NodeJS.Timeout | undefined;
  readonly hash: Buffer;

  constructor(code: string, expiresAt: number, ttlMs: number) {
    this.hash = hash(code);
    this.expiresAt = expiresAt;
    this.ended = new Promise((resolve) => { this.settle = resolve; });
    this.timer = setTimeout(() => this.end({ kind: "expired" }), ttlMs);
    this.timer.unref();
  }

  end(e: WindowEnd): void {
    if (this.settled) return;
    this.settled = true;
    clearTimeout(this.timer);
    this.settle(e);
  }
  get open(): boolean { return !this.settled; }
}

export class Codes {
  private current: PairingWindow | undefined;
  private now: () => number;
  private ttlMs: number;
  private maxMisses: number;
  private random: () => string;

  constructor(opts: CodesOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.ttlMs = opts.ttlMs ?? CODE_TTL_MS;
    this.maxMisses = opts.maxMisses ?? MAX_MISSES;
    this.random = opts.random ?? randomCode;
  }

  /**
   * A new window replaces the previous one, and clears the miss count and any lock.
   * `code` (XXXX-XXXX) is returned once for display; the window keeps only its hash.
   */
  open(): { code: string; window: PairingWindow } {
    this.current?.end({ kind: "cancelled" });
    const code = this.random();
    this.current = new PairingWindow(code, this.now() + this.ttlMs, this.ttlMs);
    return { code: formatCode(code), window: this.current };
  }

  cancel(): void { this.current?.end({ kind: "cancelled" }); }

  /** Checks what a phone sent. On success the code is used up (it cannot pair a second device). */
  check(input: unknown): CheckResult {
    const code = normalizeCode(input);
    if (!code) return { ok: false, reason: "invalid" };
    const w = this.current;
    if (!w) return { ok: false, reason: "none" };
    if (w.locked) return { ok: false, reason: "locked" };
    const match = timingSafeEqual(hash(code), w.hash);
    if (!match) {
      if (!w.open) return { ok: false, reason: "wrong" }; // closed window: nothing left to guess, nothing to count
      if (++w.misses >= this.maxMisses) {
        w.locked = true;
        w.end({ kind: "locked" });
        return { ok: false, reason: "locked" };
      }
      return { ok: false, reason: "wrong" };
    }
    if (w.used) return { ok: false, reason: "used" };
    if (this.now() > w.expiresAt || !w.open) {
      w.end({ kind: "expired" });
      return { ok: false, reason: "expired" };
    }
    w.used = true;
    return { ok: true, window: w };
  }
}
