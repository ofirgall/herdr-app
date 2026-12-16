import { randomBytes } from "node:crypto";
import type { MachineRoute } from "./bridge.ts";

export const TICKET_TTL_MS = 60_000;
export const GRANT_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_TICKETS = 500;
const MAX_GRANTS_PER_DEVICE = 50;

/** What a ticket or grant lets through: one device, one machine, one port. */
export interface Scope {
  deviceId: string;
  /** The machine name the page is on: this computer's name, or one `machine.list` gives. */
  machine: string;
  /** Whether `machine` is this computer (dialled directly) or reached through its route. */
  local: boolean;
  /** `localhost`, `127.0.0.1` or `::1`, as the url named it. */
  host: string;
  port: number;
  /** The url's authority (`localhost:5174`), sent to the page's server as Host. */
  authority: string;
  /** How to reach a machine other than this computer (from `machine.list` when the ticket was issued). */
  route?: MachineRoute;
}

interface Entry extends Scope { expires: number }

const token = (): string => randomBytes(32).toString("base64url");

/** Tickets (60 s, single use) and the grants they turn into (12 h). Memory only: a restart drops both. */
export class Grants {
  private tickets = new Map<string, Entry>();
  private grants = new Map<string, Entry>();

  constructor(private now: () => number = Date.now) {}

  private sweep(): void {
    const t = this.now();
    for (const m of [this.tickets, this.grants]) for (const [k, v] of m) if (v.expires <= t) m.delete(k);
  }

  issueTicket(scope: Scope): string {
    this.sweep();
    while (this.tickets.size >= MAX_TICKETS) this.tickets.delete(this.tickets.keys().next().value!);
    const id = token();
    this.tickets.set(id, { ...scope, expires: this.now() + TICKET_TTL_MS });
    return id;
  }

  /** Spends the ticket (it is gone either way) and returns a grant id, or null for an unknown, used or expired ticket. */
  redeem(ticket: string): { grant: string; maxAgeS: number } | null {
    const e = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    if (!e || e.expires <= this.now()) return null;
    const mine = [...this.grants].filter(([, g]) => g.deviceId === e.deviceId);
    while (mine.length >= MAX_GRANTS_PER_DEVICE) this.grants.delete(mine.shift()![0]);
    const id = token();
    this.grants.set(id, { ...e, expires: this.now() + GRANT_TTL_MS });
    return { grant: id, maxAgeS: Math.floor(GRANT_TTL_MS / 1000) };
  }

  /** The scope of a live grant, with the seconds it has left. */
  lookup(grant: string): { scope: Scope; maxAgeS: number } | null {
    const e = this.grants.get(grant);
    if (!e) return null;
    const left = e.expires - this.now();
    if (left <= 0) { this.grants.delete(grant); return null; }
    const { expires: _x, ...scope } = e;
    return { scope, maxAgeS: Math.max(1, Math.floor(left / 1000)) };
  }

  /** Drops every ticket and grant of a device (it was revoked). */
  revokeDevice(deviceId: string): void {
    for (const m of [this.tickets, this.grants]) for (const [k, v] of m) if (v.deviceId === deviceId) m.delete(k);
  }

  get size(): { tickets: number; grants: number } { return { tickets: this.tickets.size, grants: this.grants.size }; }
}
