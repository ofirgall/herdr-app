/**
 * Notifications on the phone (design D9): turning them on and off from a tap, and, when the app
 * opens or comes back, closing notifications for agents that no longer wait and setting the badge.
 */
import type { MachineManager } from "../core";
import type { PushPrefs } from "./api";
import type { HostLink } from "./pairing";
import { iosTab, type Platform } from "./platform";

export type NotifyState =
  | { kind: "not-paired" }
  /** iOS Safari tab: push exists only in the home screen app. */
  | { kind: "ios-tab" }
  /** Not a secure context (plain HTTP): no service worker, no push. */
  | { kind: "insecure" }
  | { kind: "unsupported" }
  /** The person blocked notifications for the app in the system settings. */
  | { kind: "denied" }
  | { kind: "off" }
  | { kind: "on"; endpoint: string };

export interface SubscriptionLike {
  endpoint: string;
  options?: { applicationServerKey?: ArrayBuffer | null };
  toJSON(): { endpoint?: string; keys?: Record<string, string> };
  unsubscribe(): Promise<boolean>;
}

export interface NotificationLike { tag: string; close(): void }

export interface RegistrationLike {
  pushManager: {
    getSubscription(): Promise<SubscriptionLike | null>;
    subscribe(o: { userVisibleOnly: boolean; applicationServerKey: Uint8Array<ArrayBuffer> }): Promise<SubscriptionLike>;
  };
  getNotifications?(filter?: { tag?: string }): Promise<NotificationLike[]>;
}

export interface PushDeps {
  platform: Platform;
  link: HostLink;
  /** The service worker registration, or undefined when none is running (dev server, plain HTTP). */
  registration: () => Promise<RegistrationLike | undefined>;
  requestPermission: () => Promise<NotificationPermission>;
  userAgent: string;
  /** Sets the app icon badge (`navigator.setAppBadge`); 0 clears it. Missing where unsupported. */
  setBadge?: (n: number) => Promise<void>;
}

/** A VAPID public key (base64url) as the bytes `pushManager.subscribe` takes. */
export function base64UrlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const sameBytes = (a: ArrayBuffer | null | undefined, b: Uint8Array) => {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
};

/** What blocks notifications before any async step, or null. */
export function blocker(platform: Platform, paired: boolean): NotifyState | null {
  if (iosTab(platform)) return { kind: "ios-tab" };
  if (!paired) return { kind: "not-paired" };
  if (!platform.secure) return { kind: "insecure" };
  if (!platform.pushSupported) return { kind: "unsupported" };
  if (platform.permission() === "denied") return { kind: "denied" };
  return null;
}

export class PushClient {
  constructor(private d: PushDeps) {}

  private token(): string | undefined { return this.d.link.pairing.get()?.token; }

  async state(): Promise<NotifyState> {
    const b = blocker(this.d.platform, !!this.token());
    if (b) return b;
    const reg = await this.d.registration();
    if (!reg) return { kind: "unsupported" };
    const sub = await reg.pushManager.getSubscription();
    return sub && this.d.platform.permission() === "granted" ? { kind: "on", endpoint: sub.endpoint } : { kind: "off" };
  }

  /**
   * Turns notifications on. Call it straight from the tap: the permission prompt comes first,
   * before anything else is awaited (iOS only shows it from a user gesture).
   */
  async enable(): Promise<NotifyState> {
    const b = blocker(this.d.platform, !!this.token());
    if (b) return b;
    const permission = await this.d.requestPermission();
    if (permission === "denied") return { kind: "denied" };
    if (permission !== "granted") return { kind: "off" };
    const token = this.token();
    const reg = await this.d.registration();
    if (!token) return { kind: "not-paired" };
    if (!reg) return { kind: "unsupported" };
    const key = base64UrlToBytes((await this.d.link.api.pushKey(token)).publicKey);
    let sub = await reg.pushManager.getSubscription();
    // A subscription made with older push keys (`push-keys --force` on the computer) can't receive: make a new one.
    if (sub && sub.options?.applicationServerKey !== undefined && !sameBytes(sub.options.applicationServerKey, key)) {
      await sub.unsubscribe().catch(() => false);
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const json = sub.toJSON();
    await this.d.link.api.subscribe(token, { endpoint: sub.endpoint, keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" } }, this.d.userAgent);
    return { kind: "on", endpoint: sub.endpoint };
  }

  /** Turns notifications off: the host forgets the subscription, then the browser drops it. */
  async disable(): Promise<NotifyState> {
    const token = this.token();
    const reg = await this.d.registration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      if (token) await this.d.link.api.unsubscribe(token, sub.endpoint).catch(() => undefined);
      await sub.unsubscribe().catch(() => false);
    }
    return (await this.state().catch(() => null)) ?? { kind: "off" };
  }

  /** Host-side prefs; the latest copy is kept on the pairing record. */
  async prefs(): Promise<PushPrefs> {
    const token = this.token();
    if (!token) throw new Error("not paired");
    const p = await this.d.link.api.prefs(token);
    this.d.link.pairing.patch({ prefs: p });
    return p;
  }

  async setPrefs(patch: Partial<PushPrefs>): Promise<PushPrefs> {
    const token = this.token();
    if (!token) throw new Error("not paired");
    const p = await this.d.link.api.setPrefs(token, patch);
    this.d.link.pairing.patch({ prefs: p });
    return p;
  }

  /**
   * Closes the notifications of agents that no longer wait, and sets the badge (design D9). Uses
   * the machines' current state; for machines not connected, their notifications stay, and the
   * badge comes from the host (`/api/push/badge`) when it can be asked.
   */
  async sync(machines: MachineManager): Promise<{ closed: number; badge: number }> {
    const rec = this.d.link.pairing.get();
    const finished = rec?.prefs?.finished ?? false;
    const w = waitingNow(machines, finished, rec?.computer);
    const reg = await this.d.registration().catch(() => undefined);
    let closed = 0;
    for (const n of (await reg?.getNotifications?.().catch(() => [])) ?? []) {
      if (!n.tag || w.tags.has(n.tag) || !w.known(n.tag)) continue;
      n.close();
      closed++;
    }
    let badge = w.tags.size;
    if (!w.complete && rec) badge = await this.d.link.api.badge(rec.token).then((r) => r.count, () => badge);
    await this.d.setBadge?.(badge).catch(() => undefined);
    return { closed, badge };
  }
}

/**
 * Agents waiting now, as notification tags (`<machine>/<address>`, the host's tag form): needs
 * you, plus done-and-unseen when Finished is on. `known(tag)`: whether a connected machine tells
 * us about that agent (its own machine, or the paired computer's core, which forwards all).
 * `complete`: every machine is connected.
 */
export function waitingNow(machines: MachineManager, finished: boolean, computer?: string): { tags: Set<string>; known: (tag: string) => boolean; complete: boolean } {
  const sessions = machines.list();
  const connected = sessions.filter((s) => s.state.status.kind === "connected");
  const names = new Set(connected.map((s) => s.config.name));
  const forwarder = connected.some((s) => s.config.source === "host" && s.config.name === computer);
  const tags = new Set<string>();
  for (const r of machines.inbox()) {
    if (!names.has(r.machineName)) continue;
    if (r.group === "needs-you" || (finished && r.group === "done")) tags.add(r.origin ? r.address : `${r.machineName}/${r.address}`);
  }
  const known = (tag: string) => {
    const slash = tag.indexOf("/");
    return slash > 0 && (names.has(tag.slice(0, slash)) || forwarder);
  };
  return { tags, known, complete: sessions.length > 0 && connected.length === sessions.length };
}
