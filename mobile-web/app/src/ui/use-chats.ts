/**
 * The Chats tab's model on screen: one call to the shared `build()` over the machine slots, plus this
 * phone's own fold states (stored on the phone) and "Show more" / "older" steps. The screen and its
 * sheets read the same view through `useChats`.
 */
import { signal } from "@preact/signals";
import { RECENT_DAYS } from "@herdr/agent-model/fr.js";
import { useEffect, useState } from "preact/hooks";
import { chatsView, slotsOf, type ChatsView, type Slot, type SlotCache } from "../model/chats";
import { useSubscription } from "./hooks";
import { useServices } from "./services";

export const FOLDS_PREF = "chats.folds";
/** Steps of the "older chats" window, in days. */
export const DAY_STEPS = [RECENT_DAYS, 30, 60, 90, 180, 365] as const;

/** Not persisted: how many closed chats "Show more" revealed per card, and how far back fr was asked. */
export const chatsUi = signal<{ days: number; more: Record<string, number> }>({ days: RECENT_DAYS, more: {} });

interface Folds { expanded: string[]; folded: string[] }

const parseFolds = (raw: string | undefined): Folds => {
  try {
    const v = JSON.parse(raw || "{}");
    const list = (x: unknown) => (Array.isArray(x) ? x.filter((k): k is string => typeof k === "string") : []);
    return { expanded: list(v?.expanded), folded: list(v?.folded) };
  } catch { return { expanded: [], folded: [] }; }
};

export interface UseChats {
  view: ChatsView;
  slots: Slot[];
  slot(name: string): Slot | undefined;
  caches: ReadonlyMap<string, SlotCache>;
  /** The card is drawn as its header only: folded by the model (a minimized group, Archived) or by this phone. */
  collapsed(card: ChatsView["cards"][number]): boolean;
  toggle(card: ChatsView["cards"][number]): void;
  showMore(cardId: string): void;
  /** Hides the revealed closed chats of a card again (the model's `less` row). */
  showLess(cardId: string): void;
  days: number;
  /** The next window back, or null at the widest. */
  older: number | null;
  showOlder(): void;
  now: number;
}

/** The wall clock, ticking every 30 s while a screen reads it. */
function useMinuteClock(): number {
  const [t, setT] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setT(Date.now()), 30_000); return () => clearInterval(i); }, []);
  return t;
}

export function useChats(): UseChats {
  const { machines, chats, store } = useServices();
  useSubscription(machines);
  useSubscription(chats);
  useSubscription(store);
  const now = useMinuteClock();
  const ui = chatsUi.value;
  const folds = parseFolds(store.getPref(FOLDS_PREF));
  const slots = slotsOf(machines.list());
  const view = chatsView(slots, chats.machines, { now: Math.max(now, 0), days: ui.days, expanded: folds.expanded, more: ui.more });
  const save = (next: Folds) => store.setPref(FOLDS_PREF, next.expanded.length || next.folded.length ? JSON.stringify(next) : undefined);
  const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((k) => k !== id) : [...list, id]);
  const step = DAY_STEPS.find((d) => d > ui.days) ?? null;
  return {
    view, slots, caches: chats.machines, now, days: ui.days,
    slot: (name) => slots.find((s) => s.name === name),
    collapsed: (card) => card.folded || folds.folded.includes(card.id),
    toggle: (card) => {
      // A minimized group and Archived open and close through the model's `expanded`; the rest fold on this phone.
      if (card.minimized || card.kind === "archived") save({ ...folds, expanded: flip(folds.expanded, card.id) });
      else save({ ...folds, folded: flip(folds.folded, card.id) });
    },
    showLess: (id) => { chatsUi.value = { ...ui, more: { ...ui.more, [id]: 0 } }; },
    showMore: (id) => { chatsUi.value = { ...ui, more: { ...ui.more, [id]: (ui.more[id] ?? 0) + 10 } }; },
    older: step,
    showOlder: () => { if (step) chatsUi.value = { ...ui, days: step }; },
  };
}
