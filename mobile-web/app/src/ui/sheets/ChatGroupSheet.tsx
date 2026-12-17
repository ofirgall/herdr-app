/** A Chats card's menu (long-press on its header): fold, move, new group, rename, minimize, delete. Writes `herdr.conversations`. */
import type { Card } from "@herdr/agent-model/conversations.js";
import { useState } from "preact/hooks";
import { Sheet } from "../components";
import { makeOps } from "../chats-ops";
import { useServices } from "../services";
import { closeAllSheets, closeSheet, openSheet } from "../sheets";
import { useChats } from "../use-chats";
import { openNameSheet } from "./GroupSheet";

export function ChatGroupSheet({ cardId }: { cardId: string }) {
  const services = useServices();
  const c = useChats();
  const [confirming, setConfirming] = useState(false);
  const card = c.view.cards.find((k: Card) => k.id === cardId);
  if (!card) return <Sheet label="Group" onClose={closeSheet}><h2>Group</h2><p>This group is gone.</p></Sheet>;
  const slot = c.slot(card.machine);
  const ops = makeOps(services);
  const online = !!slot?.online;
  const own = card.kind === "group" || card.kind === "repo";
  const list = c.view.cards.filter((k: Card) => k.machine === card.machine && (k.kind === "group" || k.kind === "repo"));
  const at = list.findIndex((k: Card) => k.id === card.id);
  const done = (p: Promise<boolean>) => { void p.then((ok) => { if (ok) closeAllSheets(); }); };
  const { running, closed } = card.counts;

  if (confirming) {
    return (
      <Sheet label="Delete group" onClose={closeSheet}>
        <div class="sp-confirm" role="alertdialog" aria-label="Delete group">
          <p>Delete group {card.title}? Its {closed + running} {closed + running === 1 ? "chat goes" : "chats go"} back to {card.machine}'s repo groups. Nothing is closed.</p>
          <div class="actions">
            <button class="btn" onClick={() => setConfirming(false)}>Cancel</button>
            <button class="btn danger" onClick={() => done(ops.deleteGroup(slot, card))}>Delete</button>
          </div>
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet label="Group" onClose={closeSheet}>
      <h2><i>{card.title}</i></h2>
      <p>{card.machine} · {running} running · {closed} closed</p>
      <div class="sp-actions">
        <button class="menu-item" onClick={() => { c.toggle(card); closeSheet(); }}>{c.collapsed(card) ? "Unfold" : "Fold"}</button>
        {own && at > 0 ? <button class="menu-item" disabled={!online} onClick={() => done(ops.moveGroup(slot, c.view.cards, card, -1))}>Move up</button> : null}
        {own && at >= 0 && at < list.length - 1 ? <button class="menu-item" disabled={!online} onClick={() => done(ops.moveGroup(slot, c.view.cards, card, 1))}>Move down</button> : null}
        <button class="menu-item" disabled={!online} onClick={() => openNameSheet({ title: "New group", action: "OK", onSubmit: (name) => { void ops.newGroup(slot, name).then((ok) => { if (ok) closeAllSheets(); }); } })}>New group</button>
        {own ? (
          <button class="menu-item" disabled={!online} onClick={() => openNameSheet({ title: "Rename group", action: "Rename", initial: card.title, onSubmit: (name) => { void ops.renameGroup(slot, card, name).then((ok) => { if (ok) closeAllSheets(); }); } })}>Rename</button>
        ) : null}
        {own ? <button class="menu-item" disabled={!online} onClick={() => done(ops.minimize(slot, card, !card.minimized))}>{card.minimized ? "Restore" : "Minimize"}</button> : null}
        {card.kind === "group" ? <button class="menu-item danger" disabled={!online} onClick={() => setConfirming(true)}>Delete</button> : null}
      </div>
      {card.kind === "repo" ? <p class="muted">Renaming a repo group makes it your own group with its current chats.</p> : null}
    </Sheet>
  );
}

export const openChatGroupSheet = (cardId: string): void => openSheet(<ChatGroupSheet cardId={cardId} />);
