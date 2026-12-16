/** The browser's push side, faked: platform flags, permission prompt, a registration with a push manager and notifications. */
import { vi } from "vitest";
import { HostApi } from "../../src/host/api";
import { PairingStore } from "../../src/host/pairing";
import type { Platform } from "../../src/host/platform";
import type { NotificationLike, RegistrationLike, SubscriptionLike } from "../../src/host/push";
import type { CreateOptions } from "../../src/ui/services";
import { MemoryStorage } from "../ui/setup";
import { FakeHost, TOKEN } from "./fake-host";

export interface PushEnvOptions {
  standalone?: boolean;
  ios?: boolean;
  secure?: boolean;
  pushSupported?: boolean;
  permission?: NotificationPermission;
  /** The prompt's answer. */
  answer?: NotificationPermission;
  paired?: boolean;
  /** No service worker registration. */
  noWorker?: boolean;
}

export class FakeNotification implements NotificationLike {
  closed = false;
  constructor(readonly tag: string) {}
  close() { this.closed = true; }
}

export function pushEnv(o: PushEnvOptions = {}) {
  const host = new FakeHost();
  const storage = new MemoryStorage();
  const pairing = new PairingStore(storage);
  if (o.paired !== false) pairing.set({ token: TOKEN, device: { name: "iphone", fingerprint: "SHA256:phone" }, computer: "studio", pairedAt: "2026-12-01T00:00:00Z", excluded: [] });
  let permission: NotificationPermission = o.permission ?? "default";
  const platform: Platform = {
    standalone: o.standalone ?? true, ios: o.ios ?? true, secure: o.secure ?? true, pushSupported: o.pushSupported ?? true,
    permission: () => permission,
  };
  let sub: (SubscriptionLike & { unsubscribe: ReturnType<typeof vi.fn> }) | null = null;
  const makeSub = (endpoint: string, key?: Uint8Array) => {
    const s = {
      endpoint,
      options: { applicationServerKey: key ? key.slice().buffer : null },
      toJSON: () => ({ endpoint, keys: { p256dh: "p256-key", auth: "auth-secret" } }),
      unsubscribe: vi.fn(async () => { if (sub === s) sub = null; return true; }),
    };
    return s;
  };
  const notifications: FakeNotification[] = [];
  const subscribe = vi.fn(async (opts: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) => (sub = makeSub("https://web.push.apple.com/abc", opts.applicationServerKey)));
  const registration: RegistrationLike = {
    pushManager: { getSubscription: async () => sub, subscribe },
    getNotifications: async () => notifications.filter((n) => !n.closed),
  };
  const requestPermission = vi.fn(async () => { permission = o.answer ?? "granted"; return permission; });
  const setBadge = vi.fn(async (_n: number) => {});
  const extra: Partial<CreateOptions> = {
    api: new HostApi(host.fetch), pairing, platform, relayUrl: () => "wss://studio.tail0.ts.net",
    pushDeps: { registration: async () => (o.noWorker ? undefined : registration), requestPermission, userAgent: "Mozilla/5.0 (iPhone)", setBadge },
  };
  return {
    host, pairing, platform, extra, subscribe, requestPermission, setBadge, notifications,
    get sub() { return sub; },
    setSub: (endpoint: string, key?: Uint8Array) => { sub = makeSub(endpoint, key); return sub; },
    setPermission: (p: NotificationPermission) => { permission = p; },
  };
}
