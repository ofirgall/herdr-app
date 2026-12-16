/**
 * The pairing feature inside the host: codes, devices, machine list, the phone-facing
 * routes, and the control commands `pair`, `revoke`, `machines`, `devices`.
 */
import { randomBytes } from "node:crypto";
import type { Host } from "../host.ts";
import { HttpError, reply } from "../router.ts";
import { Codes, type CodesOptions } from "./codes.ts";
import { DeviceStore, cleanDeviceName, type DeviceInfo } from "./devices.ts";
import { KeyError, addAuthorizedKey, homeOf, parsePublicKeyLine, removeAuthorizedKey, type ParsedKey } from "./keys.ts";
import { RELAY_ALLOW, resolveMachines, type Excluded, type Machine, type MachineList } from "./machines.ts";

/** How long a confirmed-or-waiting phone request lives (the code's own 10 minutes are over once it is used). */
const REQUEST_TTL_MS = 10 * 60 * 1000;
const PENDING_KEEP_MS = 60 * 60 * 1000;

export type PairState = "waiting" | "declined" | "expired" | "failed" | "paired" | "paired-collected";

interface Pending {
  id: string;
  state: PairState;
  deviceName: string;
  key: ParsedKey;
  createdAt: number;
  error?: string;
  /** Held until the phone collects it once. */
  result?: { deviceToken: string; device: { name: string; fingerprint: string }; machines: Machine[]; excluded: Excluded[] };
}

export type RevokedHook = (device: DeviceInfo) => void | Promise<void>;
const hooks = new WeakMap<Host, RevokedHook[]>();

/**
 * Subscribe to revocations: `fn(device)` runs when `herdr-mobile revoke` invalidates a device
 * (token already dead), so other modules can drop what they hold for it (push subscriptions).
 * Works whatever the order modules start in. Failures are logged and do not stop the revoke.
 */
export function onDeviceRevoked(host: Host, fn: RevokedHook): void {
  const list = hooks.get(host) ?? [];
  list.push(fn);
  hooks.set(host, list);
}

/** Runs every revoke hook for `info`; a failing hook is logged and the others still run. */
export async function notifyDeviceRevoked(host: Host, info: DeviceInfo): Promise<void> {
  for (const fn of hooks.get(host) ?? []) {
    try { await fn(info); } catch (e) { host.log(`revoke hook failed: ${(e as Error).message}`); }
  }
}

export interface PairingOptions extends CodesOptions {
  /** Default: `machine.list` through host.core. Only used to show the machines behind this computer (the `machines` command). */
  listCore?: () => Promise<unknown>;
  hostname?: string;
  username?: string;
}

export class Pairing {
  readonly devices: DeviceStore;
  readonly codes: Codes;
  private pending = new Map<string, Pending>();
  private now: () => number;

  constructor(readonly host: Host, private opts: PairingOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.devices = new DeviceStore(host.state, this.now);
    this.codes = new Codes(opts);
  }

  get home(): string { return homeOf(this.host.env); }

  // ---- machine list ----------------------------------------------------------------------

  /** What a phone gets: this computer only. Needs no herdr-core; the others come through it. */
  machines(): Promise<MachineList> {
    return resolveMachines({
      runner: this.host.runner, env: this.host.env,
      ...(this.opts.hostname ? { hostname: this.opts.hostname } : {}), ...(this.opts.username ? { username: this.opts.username } : {}),
    });
  }

  /** The names herdr-core lists (the machines reached through this computer); empty when the core is down. */
  async coreMachines(): Promise<string[]> {
    try {
      const l: any = await (this.opts.listCore ?? (() => this.host.core.call("machine.list", {}, 5000)))();
      return (Array.isArray(l?.machines) ? l.machines : []).map((m: any) => String(m?.name ?? "")).filter(Boolean);
    } catch { return []; }
  }

  // ---- phone requests --------------------------------------------------------------------

  private sweep(): void {
    const t = this.now();
    for (const [id, p] of this.pending) {
      if (p.state === "waiting" && t - p.createdAt > REQUEST_TTL_MS) p.state = "expired";
      if (t - p.createdAt > PENDING_KEEP_MS) this.pending.delete(id);
    }
  }

  submit(body: unknown): { id: string } {
    const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
    let key: ParsedKey;
    try { key = parsePublicKeyLine(b.publicKeyLine); } catch (e) {
      if (e instanceof KeyError) throw new HttpError(400, e.message);
      throw e;
    }
    const r = this.codes.check(b.code);
    if (!r.ok) {
      const map = {
        invalid: [400, "the code is 8 letters and digits, like ABCD-1234"],
        none: [403, "no pairing is in progress; run `herdr-mobile pair` on the computer"],
        wrong: [403, "wrong code"],
        expired: [410, "the code expired; run `herdr-mobile pair` again"],
        used: [410, "this code was already used; run `herdr-mobile pair` again"],
        locked: [429, "too many wrong codes; run `herdr-mobile pair` again"],
      } as const;
      const [status, error] = map[r.reason];
      throw new HttpError(status, error, { "X-Pair-Reason": r.reason });
    }
    this.sweep();
    const p: Pending = { id: randomBytes(16).toString("base64url"), state: "waiting", deviceName: cleanDeviceName(b.deviceName), key, createdAt: this.now() };
    this.pending.set(p.id, p);
    r.window.end({ kind: "request", value: p });
    return { id: p.id };
  }

  poll(id: string): unknown {
    this.sweep();
    const p = this.pending.get(id);
    if (!p) throw new HttpError(404, "unknown pairing request");
    if (p.state === "paired") {
      const out = { state: "paired", ...p.result };
      delete p.result; // the token is handed out once
      p.state = "paired-collected";
      return out;
    }
    return p.state === "failed" ? { state: "failed", error: p.error } : { state: p.state };
  }

  // ---- the pair command ------------------------------------------------------------------

  async runPair(ctx: import("../control.ts").ControlContext): Promise<unknown> {
    const { code, window: w } = this.codes.open();
    ctx.emit("waiting", { code, expiresAt: w.expiresAt, url: this.host.url });
    const onAbort = () => w.end({ kind: "cancelled" });
    ctx.signal.addEventListener("abort", onAbort);
    let end;
    try { end = await w.ended; } finally { ctx.signal.removeEventListener("abort", onAbort); }
    if (end.kind !== "request") {
      ctx.emit(end.kind);
      return { ok: false, reason: end.kind };
    }
    const req = end.value as Pending;
    ctx.emit("request", { deviceName: req.deviceName, fingerprint: req.key.fingerprint });

    let yes = false;
    try {
      yes = await ctx.confirm(`Authorize "${req.deviceName}" with key ${req.key.fingerprint}?`);
    } finally {
      if (!yes) req.state = "declined";
    }
    if (!yes) { ctx.emit("declined"); return { ok: false, reason: "declined" }; }
    if (this.now() - req.createdAt > REQUEST_TTL_MS) {
      req.state = "expired";
      ctx.emit("expired");
      return { ok: false, reason: "expired" };
    }

    // Device first (nothing else changed before this succeeds), then the key; undo the device if the key cannot be written.
    let created;
    try {
      created = this.devices.create({ name: req.deviceName, publicKeyLine: req.key.line, fingerprint: req.key.fingerprint });
    } catch (e) { return this.fail(req, e); }
    const { device, token } = created;
    let local: "added" | "present";
    try { local = addAuthorizedKey(this.home, req.key); } catch (e) {
      this.devices.remove(device.id);
      return this.fail(req, e, "could not write ~/.ssh/authorized_keys");
    }
    ctx.emit("authorized", { machine: "this computer", result: local });

    const list = await this.machines();
    req.result = { deviceToken: token, device: { name: device.name, fingerprint: device.fingerprint }, machines: list.machines, excluded: list.excluded };
    req.state = "paired";
    ctx.emit("paired", { name: device.name, fingerprint: device.fingerprint, machines: list.machines.map((m) => m.name) });
    return { ok: true, device: { name: device.name, fingerprint: device.fingerprint } };
  }

  private fail(req: Pending, e: unknown, what = "pairing failed"): unknown {
    req.state = "failed";
    req.error = what;
    this.host.reportError(e);
    return { ok: false, reason: "failed", error: `${what}: ${(e as Error).message}` };
  }

  // ---- the revoke command ----------------------------------------------------------------

  async runRevoke(ctx: import("../control.ts").ControlContext): Promise<unknown> {
    const name = String((ctx.args as { name?: unknown } | null)?.name ?? "").trim();
    if (!name) throw new Error("revoke needs a device name (see `herdr-mobile devices`)");
    const dev = this.devices.find(name);
    if (!dev) throw new Error(`no device named "${name}" (see \`herdr-mobile devices\`)`);

    // 1. The token stops working now.
    const wasActive = !dev.revoked;
    if (wasActive) this.devices.revoke(dev.id);
    const { tokenHash: _h, ...info } = dev;
    ctx.emit("revoked", { name: dev.name });

    // 2. Others (push subscriptions) drop what they hold.
    if (wasActive) {
      await notifyDeviceRevoked(this.host, info);
    }

    // 3. This computer's authorized_keys (the only place the phone's key was ever added).
    let parsed: ParsedKey | undefined;
    try { parsed = parsePublicKeyLine(dev.publicKeyLine); } catch { /* damaged record: nothing to remove by blob */ }
    let removed = 0;
    if (parsed) removed = removeAuthorizedKey(this.home, parsed);
    ctx.emit("key-removed", { machine: "this computer", removed });

    // The record goes with the key: nothing else holds it.
    this.devices.remove(dev.id);
    return { ok: true, name: dev.name, removedLocal: removed };
  }
}

export function createPairing(host: Host, opts: PairingOptions = {}): Pairing {
  const p = new Pairing(host, opts);
  host.http.setAuthenticator((token) => {
    try { return p.devices.authenticate(token); } catch (e) { host.reportError(e); return null; }
  });
  host.http.setAllow(() => RELAY_ALLOW);

  const r = host.http.router;
  r.add("POST", "/api/pair", (req) => reply(202, p.submit(req.body)), { auth: "open" });
  r.add("GET", "/api/pair/:id", (req) => p.poll(req.params.id!), { auth: "open" });
  r.add("GET", "/api/machines", async () => p.machines());

  host.control.add("pair", (ctx) => p.runPair(ctx));
  host.control.add("revoke", (ctx) => p.runRevoke(ctx));
  host.control.add("machines", async () => ({ ...(await p.machines()), core: await p.coreMachines() }));

  host.status.add("pairing", () => ({ devices: p.devices.active().length }));
  return p;
}

/** Registered in modules/index.ts. */
export const pairingModule = (host: Host): void => { createPairing(host); };
