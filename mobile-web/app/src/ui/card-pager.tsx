/**
 * The pager on a running chat's screen: the card's name, "i of n", dots and previous/next arrows over the card's
 * running chats (the shared model's `cardStrip`). A horizontal swipe on the screen's header bar steps the same way,
 * wrapping at the ends, and opens the same kind of screen (terminal → terminal, conversation → conversation) with a
 * replace, so Back still returns to the list. Hidden with one running chat or none. Swipes on the content are not ours.
 */
import { stepChats } from "@herdr/agent-model/conversations.js";
import { Icon } from "./components";
import { prefersReducedMotion, useSwipe, type SwipeHandlers } from "./swipe";
import { conversationHref, navigate, terminalHref } from "./route";
import { useChats, type CardStrip } from "./use-chats";

export type PagerKind = "terminal" | "conversation";

export interface CardPager {
  strip: CardStrip;
  /** 0-based position of the open chat. */
  at: number;
  go(dir: 1 | -1): void;
  /** Spread on the header bar. */
  handlers: SwipeHandlers;
  /** The header's own offset while a finger drags it (px; 0 under reduced motion). */
  dx: number;
}

export function useCardPager(kind: PagerKind, machineId: string, address: string, onStart?: () => void): CardPager | null {
  const strip = useChats().strip(machineId, address);
  const at = strip ? strip.chats.findIndex((c) => c.terminal === address) : -1;
  const go = (dir: 1 | -1) => {
    if (!strip) return;
    const next = stepChats(strip.chats, strip.chats[at], dir);
    if (!next || next.terminal === address) return;
    navigate(kind === "conversation" ? conversationHref(strip.machineId, next.terminal) : terminalHref(strip.machineId, next.terminal), true);
  };
  // Swipe left = next, right = previous (the content moves with the finger).
  const { handlers, dx } = useSwipe({ can: () => true, fire: (d) => go(d === "left" ? 1 : -1), ...(onStart ? { onStart } : {}), reduced: prefersReducedMotion });
  if (!strip || at < 0 || strip.chats.length < 2) return null;
  return { strip, at, go, handlers, dx };
}

/** Props for the header bar element: the swipe, and the click it swallows. */
export function pagerProps(p: CardPager | null) {
  return p ? {
    onPointerDown: p.handlers.onPointerDown, onPointerMove: p.handlers.onPointerMove, onPointerUp: p.handlers.onPointerUp, onPointerCancel: p.handlers.onPointerCancel,
    onClickCapture: (e: Event) => { if (p.handlers.consumed()) { e.preventDefault(); e.stopPropagation(); } },
    "data-pager": "" as const,
  } : {};
}

export function CardPagerRow({ pager }: { pager: CardPager | null }) {
  if (!pager) return null;
  const { strip, at, go, dx } = pager;
  const n = strip.chats.length;
  return (
    <div class="card-pager" data-testid="card-pager" role="group" aria-label={`${strip.card.title}, chat ${at + 1} of ${n}`} style={dx ? { transform: `translateX(${dx}px)` } : undefined}>
      <button class="pg-arrow" data-testid="pager-prev" aria-label="Previous chat" onClick={() => go(-1)}>{Icon.back()}</button>
      <div class="pg-mid">
        <span class="pg-name">{strip.card.title}</span>
        <span class="pg-pos" data-testid="pager-pos">{at + 1} of {n}</span>
        <span class="pg-dots" aria-hidden="true">{strip.chats.map((c, i) => <i key={c.id} class={i === at ? "on" : ""} />)}</span>
      </div>
      <button class="pg-arrow next" data-testid="pager-next" aria-label="Next chat" onClick={() => go(1)}>{Icon.back()}</button>
    </div>
  );
}
