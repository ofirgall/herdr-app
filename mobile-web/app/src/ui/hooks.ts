import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { parseRoute, type Route } from "./route";

/** Re-renders when `subscribe`'s source changes (the core's holders all have subscribe → unsubscribe). */
export function useSubscription(source: { subscribe(cb: () => void): () => void } | undefined): void {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!source) return undefined;
    const off = source.subscribe(() => setN((n) => n + 1));
    // A change between the first render and this subscription would otherwise be missed
    // (e.g. a machine that connected before the screen started listening).
    setN((n) => n + 1);
    return off;
  }, [source]);
}

/** The clock for "time in state": one tick a second while someone reads it. */
export const now = signal(Date.now());
let ticking = 0;
let timer: ReturnType<typeof setInterval> | undefined;
export function useNow(): number {
  useEffect(() => {
    if (ticking++ === 0) timer = setInterval(() => { now.value = Date.now(); }, 1000);
    return () => { if (--ticking === 0) clearInterval(timer); };
  }, []);
  return now.value;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

/** Calls `fn` after `ms` of pressing (long-press menus); a move or release cancels. */
export function longPress(fn: () => void, ms = 500) {
  let t: ReturnType<typeof setTimeout> | undefined;
  let fired = false;
  const cancel = () => { clearTimeout(t); t = undefined; };
  return {
    onPointerDown: () => { fired = false; cancel(); t = setTimeout(() => { fired = true; fn(); }, ms); },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e: Event) => { e.preventDefault(); cancel(); if (!fired) { fired = true; fn(); } },
    /** True once if the press turned into a long press (swallow the click). */
    consumed: () => { const f = fired; fired = false; return f; },
  };
}
