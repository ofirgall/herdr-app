/**
 * The app's services: the machine store and manager, the device key, and the
 * SSH wiring shared by the background sessions and Add machine's test.
 * `createServices` takes the SSH opener, so demo mode and tests swap it.
 */
import { signal, type Signal } from "@preact/signals";
import { createContext } from "preact";
import { useContext } from "preact/hooks";
import { Core, MachineManager, MachineStore, UnreachableError, type VisibilitySource } from "../core";
import { pinnedFingerprints, type MachineConfig } from "../transport";
import { HostApi } from "../host/api";
import { ChatsFeed } from "./chats-feed";
import { HostData } from "../host/data";
import { HostLink, PairingStore } from "../host/pairing";
import { NO_PUSH_PLATFORM, detectPlatform, type Platform } from "../host/platform";
import { PushClient, type PushDeps } from "../host/push";
import type { DeviceKey } from "../ssh/keys";
import type { HerdrConnection, OpenOptions } from "../ssh/ssh";
import { HostKeyRejectedError, RelayError } from "../ssh/ssh";

/** `openHerdrTransport` without the key argument bound (demo mode passes a fake). */
export type OpenFn = (machine: MachineConfig, key: DeviceKey, opts: OpenOptions) => Promise<HerdrConnection>;

/** A host key waiting for the person's Trust / Cancel. */
export interface HostKeyAsk {
  machineName: string;
  fingerprint: string;
  answer(trust: boolean): void;
}

export interface ClipboardLike {
  writeText(text: string): Promise<void>;
  readText(): Promise<string>;
}

export interface Services {
  store: MachineStore;
  machines: MachineManager;
  deviceKey(): Promise<DeviceKey>;
  /** The last connection failure of each machine (kept until it connects): the Machines screen tells key and host-key problems apart with it. */
  problems: Signal<Record<string, Error>>;
  /** A first-seen host key of a saved machine, waiting for an answer (the app shows a sheet). */
  hostKeyAsk: Signal<HostKeyAsk | null>;
  /**
   * Add machine's "Test and save": SSH, `hc connect`, hello check, then hang up.
   * Rejects with the SSH errors (`KeyNotAuthorizedError`, `HostKeyRejectedError`, `RelayError`...) or the core's.
   */
  testConnection(config: MachineConfig, onHostKey: (fingerprint: string) => Promise<boolean>): Promise<{ version: string; fingerprint: string }>;
  clipboard: ClipboardLike;
  /** The paired computer: pairing, its machine list (refresh), unpair. */
  host: HostLink;
  /** The paired host's data stream store (design D5); undefined while not paired or when the app was built without it. */
  readonly hostData?: HostData;
  /** The Chats tab's data: per machine the conversations document and the recent chats, cached. */
  chats: ChatsFeed;
  /** What the browser can do (standalone, iOS tab, secure context, push). */
  platform: Platform;
  /** Notifications: on/off, prefs, closing stale ones and the badge. */
  push: PushClient;
  /** The default device name for pairing ("iphone"...). */
  deviceName: string;
  /** Demo mode: shows a ribbon. */
  demo?: boolean;
  /** Demo mode: shows a notification as a push would. */
  fakePush?: () => Promise<void>;
}

export interface CreateOptions {
  store: MachineStore;
  open: OpenFn;
  deviceKey: () => Promise<DeviceKey>;
  clipboard?: ClipboardLike;
  visibility?: VisibilitySource;
  demo?: boolean;
  fakePush?: () => Promise<void>;
  /** The host API (default: same-origin fetch). */
  api?: HostApi;
  pairing?: PairingStore;
  /** Same-origin relay URL for host machines (default: from `location`). */
  relayUrl?: () => string;
  /** Default: detected from `window` (none in Node: `NO_PUSH_PLATFORM`). */
  platform?: Platform;
  /** The service worker side of push (registration, permission prompt, badge). */
  pushDeps?: Omit<PushDeps, "platform" | "link">;
  deviceName?: string;
  /** Follow the host's data stream when paired (default true; tests that need quiet turn it off). */
  hostData?: boolean;
  /** Where the Chats tab keeps its last lists (default: localStorage; none in Node). */
  chatsStorage?: import("../core").KeyValueStorage | null;
  /** Passed to the host data store (tests). */
  hostDataOptions?: Partial<import("../host/data").HostDataOptions>;
}

export function createServices(o: CreateOptions): Services {
  let keyPromise: Promise<DeviceKey> | undefined;
  const deviceKey = () => (keyPromise ??= o.deviceKey().catch((e) => { keyPromise = undefined; throw e; }));
  const problems = signal<Record<string, Error>>({});
  const hostKeyAsk = signal<HostKeyAsk | null>(null);
  /** Host keys the person refused this run: don't ask again on every retry. */
  const refused = new Map<string, Set<string>>();

  const setProblem = (id: string, e: Error | undefined) => {
    const next = { ...problems.value };
    if (e) next[id] = e;
    else if (!(id in next)) return;
    else delete next[id];
    problems.value = next;
  };

  const ask = (machineName: string, fingerprint: string) =>
    new Promise<boolean>((resolve) => {
      hostKeyAsk.value = {
        machineName, fingerprint,
        answer(trust) { if (hostKeyAsk.value?.fingerprint === fingerprint) hostKeyAsk.value = null; resolve(trust); },
      };
    });

  const connect = async (config: MachineConfig) => {
    const key = await deviceKey();
    try {
      const { transport, hostKeyFingerprint } = await o.open(config, key, {
        onHostKey: async (fp) => {
          if (refused.get(config.id)?.has(fp)) return false;
          const ok = await ask(config.name, fp);
          if (!ok) refused.set(config.id, new Set([...(refused.get(config.id) ?? []), fp]));
          return ok;
        },
      });
      setProblem(config.id, undefined);
      // Pin a key accepted now. Changing the config restarts the session, which reconnects with the pin.
      if (!pinnedFingerprints(config).length && hostKeyFingerprint) {
        setTimeout(() => { if (o.store.get(config.id)) o.store.update(config.id, { hostKeyFingerprint }); }, 0);
      }
      return transport;
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      setProblem(config.id, err);
      // The relay could not get through (down, timed out): the row shows Unreachable and Retry.
      if (err instanceof RelayError) throw new UnreachableError(err.message);
      if (err instanceof HostKeyRejectedError) throw new Error("host key not trusted");
      throw err;
    }
  };

  const store = o.store;
  const machines = new MachineManager({ store, connect, visibility: o.visibility });
  // A forgotten machine takes its problem with it.
  store.subscribe(() => {
    const ids = new Set(store.list().map((m) => m.id));
    for (const id of Object.keys(problems.value)) if (!ids.has(id)) setProblem(id, undefined);
  });

  const platform = o.platform ?? (typeof window === "undefined" ? NO_PUSH_PLATFORM : detectPlatform());
  const host = new HostLink(o.api ?? new HostApi(), o.pairing ?? new PairingStore(typeof window === "undefined" ? null : window.localStorage), store, o.relayUrl);
  // One host data store per pairing: made when paired, closed when unpaired or re-paired with another token.
  let hostData: HostData | undefined;
  let hostToken: string | undefined;
  const syncHostData = () => {
    const token = host.pairing.get()?.token;
    if (hostData && token !== hostToken) { hostData.dispose(); hostData = undefined; }
    if (token && !hostData && o.hostData !== false) {
      hostToken = token;
      hostData = new HostData({ api: host.api, token: () => host.pairing.get()?.token ?? null, visibility: o.visibility, ...o.hostDataOptions });
      hostData.start();
    }
    if (!token) hostToken = undefined;
  };
  host.pairing.subscribe(syncHostData);
  syncHostData();
  const chats = new ChatsFeed({
    machines, host, hostData: () => hostData,
    storage: o.chatsStorage !== undefined ? o.chatsStorage : typeof window === "undefined" ? null : window.localStorage,
  });
  const push = new PushClient({
    platform, link: host,
    ...(o.pushDeps ?? {
      registration: async () => (await navigator.serviceWorker?.getRegistration().catch(() => undefined)) ?? undefined,
      requestPermission: () => Notification.requestPermission(),
      userAgent: navigator.userAgent,
      setBadge: (n: number) => {
        const nav = navigator as Navigator & { setAppBadge?(n?: number): Promise<void>; clearAppBadge?(): Promise<void> };
        return n > 0 ? nav.setAppBadge?.(n) ?? Promise.resolve() : nav.clearAppBadge?.() ?? Promise.resolve();
      },
    }),
  });

  return {
    get hostData() { return hostData; },
    store, machines, chats, deviceKey, problems, hostKeyAsk, host, push, platform, deviceName: o.deviceName ?? "phone", fakePush: o.fakePush,
    async testConnection(config, onHostKey) {
      const key = await deviceKey();
      const { transport, hostKeyFingerprint } = await o.open(config, key, { onHostKey });
      const core = await Core.connect(transport);
      const version = String(core.hello?.version ?? "");
      core.close();
      return { version, fingerprint: hostKeyFingerprint };
    },
    clipboard: o.clipboard ?? {
      writeText: (t) => navigator.clipboard.writeText(t),
      readText: () => navigator.clipboard.readText(),
    },
    demo: o.demo,
  };
}

export const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const s = useContext(ServicesContext);
  if (!s) throw new Error("no services");
  return s;
}
