/**
 * One shared 80 ms timer drives every working mark (design D8). It runs only while a mark is
 * mounted, the document is visible and the person has not asked for reduced motion.
 */
import { useEffect, useState } from "preact/hooks";

/** The layout's tab-status sand: dots pile up to a full cell, hold, drain back and rest (45 frames). */
export const SAND = [..."⠁⠂⠄⡀⡈⡐⡠⣀⣁⣂⣄⣌⣔⣤⣥⣦⣮⣶⣷⣿⣿⣿⣿⣿⣷⣶⣮⣦⣥⣤⣔⣌⣄⣂⣁⣀⡠⡐⡈⡀⠄⠂⠁⠁⠁"];
export const SAND_MS = 80;
/** What a working mark shows when nothing animates. */
export const STATIC_SAND = "⣶";

export function motionOk(): boolean {
  try { return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: no-preference)").matches; } catch { return false; }
}

/** A stable offset from a seed, so rows sharing the clock do not move in step. */
export function hashSeed(seed: string | undefined): number {
  let h = 0;
  for (const ch of seed ?? "") h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return h;
}

export function sandFrame(tick: number, seed?: string): string {
  return SAND[(tick + hashSeed(seed)) % SAND.length]!;
}

let tick = 0;
const subs = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let watching = false;

const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

function sync() {
  const want = subs.size > 0 && visible() && motionOk();
  if (want && timer === undefined) timer = setInterval(() => { tick++; for (const f of [...subs]) f(); }, SAND_MS);
  else if (!want && timer !== undefined) { clearInterval(timer); timer = undefined; }
}

/** Calls `cb` on every frame; returns the unsubscribe. */
export function subscribeFrames(cb: () => void): () => void {
  subs.add(cb);
  if (!watching && typeof document !== "undefined") { watching = true; document.addEventListener("visibilitychange", sync); }
  sync();
  return () => { subs.delete(cb); sync(); };
}

/** The sand glyph for a working mark (re-renders on each frame while animating). */
export function useSand(seed?: string): string {
  const [, setN] = useState(0);
  const animate = motionOk();
  useEffect(() => (animate ? subscribeFrames(() => setN((n) => n + 1)) : undefined), [animate]);
  return animate ? sandFrame(tick, seed) : STATIC_SAND;
}
