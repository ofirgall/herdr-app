/**
 * Horizontal swipe on a row (Inbox: left = pin, right = seen), pointer-based. It decides the axis on the
 * first few pixels: a mostly vertical move is the page's scroll and is left alone (the row's CSS has
 * `touch-action: pan-y`, so the browser then cancels the pointer), a mostly horizontal one is ours and
 * cancels the row's long-press. Under `prefers-reduced-motion` the row doesn't follow the finger; the
 * action still fires past the threshold.
 */
import { useRef, useState } from "preact/hooks";

export const SWIPE_THRESHOLD = 64;
/** Pixels before the gesture picks an axis. */
export const SWIPE_SLOP = 8;

export type SwipeDir = "left" | "right";

export interface SwipeOptions {
  threshold?: number;
  /** Which directions do something now; a disabled one doesn't move the row or fire. */
  can: (dir: SwipeDir) => boolean;
  /** Fired when released past the threshold. */
  fire: (dir: SwipeDir) => void;
  /** The press became a swipe: cancel the long-press. */
  onStart?: () => void;
  /** The row's offset in px (0 when it settles); not called under reduced motion. */
  onOffset?: (dx: number) => void;
  reduced?: () => boolean;
}

export const prefersReducedMotion = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

type Axis = "x" | "y";

export interface SwipeHandlers {
  onPointerDown(e: PointerEvent): void;
  onPointerMove(e: PointerEvent): void;
  onPointerUp(e: PointerEvent): void;
  onPointerCancel(e: PointerEvent): void;
  /** True once if the press was a swipe (swallow the click that follows). */
  consumed(): boolean;
}

export function createSwipe(o: SwipeOptions): SwipeHandlers {
  const threshold = o.threshold ?? SWIPE_THRESHOLD;
  let start: { x: number; y: number; id: number } | null = null;
  let axis: Axis | undefined;
  let moved = false;
  let swallow = false;
  const offset = (dx: number) => { if (!(o.reduced ?? prefersReducedMotion)()) o.onOffset?.(dx); };
  const settle = () => { if (moved) offset(0); start = null; axis = undefined; moved = false; };
  const dirOf = (dx: number): SwipeDir => (dx < 0 ? "left" : "right");
  return {
    onPointerDown(e) {
      // A second finger, or a mouse's other buttons, isn't a swipe.
      if (e.isPrimary === false || (e.button !== undefined && e.button > 0)) return;
      start = { x: e.clientX ?? 0, y: e.clientY ?? 0, id: e.pointerId };
      axis = undefined;
      moved = false;
      swallow = false;
    },
    onPointerMove(e) {
      if (!start || e.pointerId !== start.id) return;
      const dx = (e.clientX ?? 0) - start.x, dy = (e.clientY ?? 0) - start.y;
      if (!axis) {
        if (Math.abs(dx) < SWIPE_SLOP && Math.abs(dy) < SWIPE_SLOP) return;
        axis = Math.abs(dx) > Math.abs(dy) * 1.5 ? "x" : "y";
        o.onStart?.();
        if (axis === "x") {
          try { (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
        }
      }
      if (axis !== "x") return;
      moved = true;
      // Only toward a direction that does something; the pull is damped past the threshold.
      const d = o.can(dirOf(dx)) ? dx : 0;
      const over = Math.abs(d) - threshold;
      offset(over > 0 ? Math.sign(d) * (threshold + over * 0.35) : d);
    },
    onPointerUp(e) {
      if (!start || e.pointerId !== start.id) return;
      const dx = (e.clientX ?? 0) - start.x;
      const was = axis;
      if (was === "x" || was === "y") swallow = true;
      const hit = was === "x" && Math.abs(dx) >= threshold && o.can(dirOf(dx));
      settle();
      if (hit) o.fire(dirOf(dx));
    },
    onPointerCancel() {
      // The browser took the gesture (vertical scroll): nothing fires.
      if (axis) swallow = true;
      settle();
    },
    consumed() { const s = swallow; swallow = false; return s; },
  };
}

/** `createSwipe` for a component: the row's `style` follows the finger; spread `handlers` on the row. */
export function useSwipe(o: Omit<SwipeOptions, "onOffset">): { handlers: SwipeHandlers; dx: number } {
  const [dx, setDx] = useState(0);
  const latest = useRef(o);
  latest.current = o;
  const handlers = useRef<SwipeHandlers | undefined>(undefined);
  handlers.current ??= createSwipe({
    can: (d) => latest.current.can(d),
    fire: (d) => latest.current.fire(d),
    onStart: () => latest.current.onStart?.(),
    onOffset: setDx,
    ...(o.threshold !== undefined ? { threshold: o.threshold } : {}),
    reduced: () => (latest.current.reduced ?? prefersReducedMotion)(),
  });
  return { handlers: handlers.current, dx };
}
