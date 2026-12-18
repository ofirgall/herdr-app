/**
 * The Chats tab (the start tab): every conversation of every machine in cards, from the shared model
 * (`build()` through `useChats`), organised by `herdr.conversations`. This file draws; the list is the model's.
 */
import type { Card, ChatRow } from "@herdr/agent-model/conversations.js";
import { useEffect, useMemo } from "preact/hooks";
import { Icon } from "../components";
import { DOC_POLL_MS } from "../chats-feed";
import { useHostData } from "../use-host";
import { useSubscription } from "../hooks";
import { ChatCard, type ChatCardCtx } from "../rows/ChatCard";
import { conversationHref, hrefOf, navigate } from "../route";
import { conversationAvailable } from "../open-agent";
import { useServices } from "../services";
import { openChatGroupSheet } from "../sheets/ChatGroupSheet";
import { openChatActions, openChatSheet } from "../sheets/ChatSheets";
import { useChats } from "../use-chats";

export function ChatsScreen() {
  const services = useServices();
  const { machines, chats } = services;
  const host = useHostData();
  useSubscription(machines);
  const c = useChats();
  const hostLive = host?.state.value;
  const key = c.slots.map((s) => `${s.name}:${s.online ? 1 : 0}`).join(",");
  const latest = useMemo(() => ({ slots: c.slots }), [key]);
  // Load on arrival, when a machine comes back, when the window widens or the host answers; then poll.
  useEffect(() => {
    void chats.load(latest.slots, c.days);
    const doc = setInterval(() => void chats.load(latest.slots, c.days), DOC_POLL_MS);
    return () => clearInterval(doc);
  }, [key, c.days, hostLive]);
  useEffect(() => chats.watch(() => latest.slots), [key]);

  const ctx: ChatCardCtx = {
    now: c.now,
    collapsed: c.collapsed,
    toggle: c.toggle,
    open: (row: ChatRow) => {
      // A running Claude chat whose conversation is available goes straight to it; the rest open the sheet.
      const slot = c.slot(row.machine);
      if (row.running && !row.offline && row.terminal && slot && conversationAvailable(services, slot.sessionId, row.terminal)) navigate(conversationHref(slot.sessionId, row.terminal));
      else openChatSheet({ machine: row.machine, key: row.key });
    },
    actions: (row: ChatRow) => openChatActions({ machine: row.machine, key: row.key }),
    headerMenu: (card: Card) => openChatGroupSheet(card.id),
    newIn: (card: Card) => {
      const slot = c.slot(card.machine);
      if (slot) navigate({ name: "new-space", machineId: slot.sessionId, ...(slot.on ? { on: slot.on } : {}), ...(card.sub ? { folder: card.sub } : {}) });
    },
    showMore: (card: Card) => c.showMore(card.id),
    showLess: (card: Card) => c.showLess(card.id),
    search: (card: Card) => { if (card.scope) navigate({ name: "search", chats: true, scope: { machine: card.machine, repos: card.scope.repos, names: card.scope.names } }); },
  };

  if (!c.slots.length) {
    return (
      <div class="screen with-tabs chats-screen">
        <h1 class="screen-title">Chats</h1>
        <div class="empty">
          <div class="big">No machines yet</div>
          <a class="btn primary" href={hrefOf({ name: "add-machine" })}>Add machine</a>
        </div>
      </div>
    );
  }
  const running = c.view.cards.reduce((n: number, card: Card) => n + (card.machine && !card.offline ? card.counts.running : 0), 0);
  const byMachine = c.slots.map((s) => ({ slot: s, cards: c.view.cards.filter((card: Card) => card.machine === s.name) }));
  const several = c.slots.length > 1;
  return (
    <div class="screen with-tabs chats-screen">
      <div class="spaces-head">
        <h1 class="screen-title">Chats</h1>
        <div class="sub-row"><div class="subtitle">{running ? `${running} running` : "Nothing running"}</div></div>
      </div>
      {byMachine.map(({ slot, cards }) => (
        <section class="msec chat-machine" key={slot.name} data-machine={slot.name}>
          {several ? (
            <div class="mhead nohover">
              {Icon.monitor()}<span class="mname">{slot.name}</span>
              {!slot.online ? <span class="ktag offline">offline</span> : null}
            </div>
          ) : null}
          {c.caches.get(slot.name)?.note ? <p class="hint-line machine-hint">{c.caches.get(slot.name)!.note}</p> : null}
          {cards.length ? cards.map((card: Card) => <ChatCard key={card.id} card={card} ctx={ctx} />) : <div class="no-spaces"><div>No conversations on {slot.name}</div></div>}
        </section>
      ))}
      {c.older ? <button class="btn older" data-testid="show-older" onClick={c.showOlder}>Showing the last {c.days} days · Show older</button> : null}
    </div>
  );
}
