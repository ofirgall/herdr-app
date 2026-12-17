/**
 * Demo ez jobs: a live bus into the scripted event stream (`demoEventStream` listens), so a create
 * the person starts goes creating → ready (or failed) while they watch.
 */
import type { DataEvent } from "../../host/api";

/** An event without its `seq` (the bus numbers it). */
export type DemoEventInput = DataEvent extends infer E ? (E extends { seq: number } ? Omit<E, "seq"> : never) : never;
type Listener = (e: DataEvent) => void;
const listeners = new Set<Listener>();
/** After the scripted events (seq 2-7): events the person causes come later. */
let seq = 7;
/** A new stream starts over at the snapshot. */
export const resetDemoSeq = (): void => { seq = 7; };

export const onDemoEvent = (fn: Listener): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** Sends an event (without `seq`) to every open stream. */
export function emitDemoEvent(e: DemoEventInput): void {
  const full = { ...e, seq: ++seq } as DataEvent;
  for (const l of listeners) l(full);
}

import type { DemoHandler } from "./index";
export const routes: DemoHandler[] = [];
