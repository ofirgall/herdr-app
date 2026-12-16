/**
 * The service worker's push and notification-click handling (design D9), free of the worker
 * globals so tests can drive it with a mocked registration and clients.
 */

/** The host's push payload (host `PushPayload`): title, body, URL, tag, badge count. */
export interface Payload { t: string; b: string; u: string; tag?: string; n?: number }

export interface ClientLike {
  url: string;
  focused?: boolean;
  visibilityState?: string;
  focus(): Promise<unknown>;
  navigate?(url: string): Promise<unknown>;
  postMessage(msg: unknown): void;
}

export interface SwScope {
  registration: {
    scope: string;
    showNotification(title: string, options: NotificationOptions & { renotify?: boolean; data?: unknown }): Promise<void>;
  };
  clients: {
    matchAll(o: { type: "window"; includeUncontrolled: boolean }): Promise<readonly ClientLike[]>;
    openWindow(url: string): Promise<unknown>;
  };
  navigator?: { setAppBadge?(n?: number): Promise<void>; clearAppBadge?(): Promise<void> };
}

/** The message a focused app gets to open a URL (it sets the hash; see `listenForOpen`). */
export const OPEN_MESSAGE = "herdr-open";

export const ICON = "icon-192.png";

/** Any push data to a payload. iOS stops push for a worker that shows nothing, so unreadable data still makes one. */
export function parsePayload(data: { text(): string } | null | undefined): Payload {
  let raw = "";
  try { raw = data?.text() ?? ""; } catch { raw = ""; }
  try {
    const p = JSON.parse(raw);
    if (p && typeof p === "object" && typeof p.t === "string" && p.t) {
      return {
        t: p.t,
        b: typeof p.b === "string" ? p.b : "",
        u: typeof p.u === "string" && p.u ? p.u : "/#/",
        ...(typeof p.tag === "string" && p.tag ? { tag: p.tag } : {}),
        ...(typeof p.n === "number" && p.n >= 0 ? { n: Math.floor(p.n) } : {}),
      };
    }
  } catch { /* not JSON */ }
  return { t: "Herdr", b: raw && raw.length <= 200 && !raw.trimStart().startsWith("{") ? raw : "", u: "/#/" };
}

/** `push`: always one notification; a tagged one replaces the previous one for that agent and alerts again. */
export async function onPush(scope: SwScope, data: { text(): string } | null | undefined): Promise<void> {
  const p = parsePayload(data);
  const icon = new URL(ICON, scope.registration.scope).href;
  const shown = scope.registration.showNotification(p.t, {
    body: p.b,
    icon,
    badge: icon,
    data: { url: p.u },
    ...(p.tag ? { tag: p.tag, renotify: true } : {}),
  });
  const nav = scope.navigator;
  const badge = p.n === undefined || !nav ? Promise.resolve()
    : p.n > 0 ? nav.setAppBadge?.(p.n) ?? Promise.resolve()
    : nav.clearAppBadge?.() ?? nav.setAppBadge?.(0) ?? Promise.resolve();
  await Promise.all([shown, badge.catch(() => undefined)]);
}

/** `notificationclick`: close it, then focus an open window on that agent, or open one. */
export async function onNotificationClick(scope: SwScope, notification: { data?: any; close(): void }): Promise<void> {
  notification.close();
  const url = new URL(typeof notification.data?.url === "string" ? notification.data.url : "/#/", scope.registration.scope).href;
  const all = await scope.clients.matchAll({ type: "window", includeUncontrolled: true });
  const client = all.find((c) => c.focused) ?? all.find((c) => c.visibilityState === "visible") ?? all[0];
  if (!client) {
    await scope.clients.openWindow(url);
    return;
  }
  await client.focus().catch(() => undefined);
  // The app routes by hash: tell it, so the page doesn't reload (and keeps its connections).
  try {
    client.postMessage({ type: OPEN_MESSAGE, url });
  } catch {
    await client.navigate?.(url);
  }
}
