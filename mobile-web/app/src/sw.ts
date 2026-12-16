/// <reference lib="webworker" />
/**
 * The service worker (vite-plugin-pwa injectManifest): the app shell precache with an
 * index.html fallback for navigations, plus push and notification clicks (src/sw/handlers.ts).
 */
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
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
