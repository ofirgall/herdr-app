/// <reference lib="webworker" />
/**
 * The service worker (vite-plugin-pwa injectManifest): the app shell precache with an
 * index.html fallback for navigations, plus push and notification clicks (src/sw/handlers.ts).
 */
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { LAZY_MESSAGE, cacheLazyAssets, lazyMatch } from "./sw/lazy-cache";
import { onNotificationClick, onPush, type SwScope } from "./sw/handlers";

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (string | { url: string; revision: string | null })[] };

// autoUpdate: a new worker takes over at once.
self.addEventListener("install", () => { void self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(self.clients.claim()); });

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
// Navigations get the shell; the relay and the API never go through the cache.
registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html"), { denylist: [/^\/ssh/, /^\/api\//] }));

const scope = () => self as unknown as SwScope;

self.addEventListener("push", (e) => {
  e.waitUntil(onPush(scope(), e.data));
});

self.addEventListener("notificationclick", (e) => {
  e.waitUntil(onNotificationClick(scope(), e.notification));
});

// The embedded conversation's lazy chunks: fetched when the page is idle, served from their own cache afterwards.
const lazyDeps = () => ({ fetch: (i: string, init?: RequestInit) => fetch(i, init), caches: self.caches, scope: self.registration.scope });
self.addEventListener("message", (e) => {
  if ((e.data as { type?: string } | null)?.type === LAZY_MESSAGE) e.waitUntil(cacheLazyAssets(lazyDeps()).catch(() => undefined));
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== self.location.origin || !u.pathname.includes("/assets/")) return;
  // Reached only for what the precache did not answer.
  e.respondWith(lazyMatch(lazyDeps(), e.request).then((hit) => hit ?? fetch(e.request)));
});
