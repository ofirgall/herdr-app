/**
 * Pins live in the machine's `herdr.conversations` document (spec "Pins move to the document"), the same
 * ones the Chats tab's Pinned card shows. The Inbox, the agent sheet and the terminal header read and write them
 * here instead of the old `herdr.pinned` label (which is no longer read; the one-time label-to-document
 * migration is the desktop's, design decision 10, so the phone does not migrate).
 *
 * An agent that reports no `session` can't be pinned (there is no conversation key): `can` is false and the
 * controls are hidden or disabled.
 */
import { chatKey, chatsOf, withPin, withUnpin } from "@herdr/agent-model/conversations-doc.js";
import { useEffect } from "preact/hooks";
import { slotsOf, type Slot } from "../model/chats";
import { DOC_POLL_MS } from "./chats-feed";
import { useSubscription } from "./hooks";
import { makeOps } from "./chats-ops";
import { useServices } from "./services";

export interface Pins {
  /** The agent's conversation is pinned in its machine's document. */
  pinned(machineId: string, address: string): boolean;
  /** It has a session and its machine is connected. */
  can(machineId: string, address: string): boolean;
  /** Does it report a session at all (false: nothing to pin, hide the control). */
  pinnable(machineId: string, address: string): boolean;
  /** Pins or unpins it; resolves false (with a toast) when the write was refused. */
  toggle(machineId: string, address: string): Promise<boolean>;
}

export function usePins(): Pins {
  const services = useServices();
  const { machines, chats } = services;
  useSubscription(chats);
  useSubscription(machines);
  const find = (machineId: string, address: string): { slot: Slot; key: string } | undefined => {
    const session = machines.get(machineId);
    const rec = session?.state.terminals.find((t) => t.address === address);
    if (!session || !rec?.session) return undefined;
    const slash = address.indexOf("/");
    const slots = slotsOf([session]);
    const slot = slash > 0 ? slotsOf(machines.list()).find((s) => s.name === address.slice(0, slash)) ?? slots[0] : slots[0];
    return slot ? { slot, key: chatKey(rec.session.agent, rec.session.id) } : undefined;
  };
  const pinned = (machineId: string, address: string) => {
    const f = find(machineId, address);
    return !!f && chatsOf(chats.machines.get(f.slot.name)?.doc ?? null).get(f.key)?.pinned != null;
  };
  return {
    pinned,
    pinnable: (m, a) => !!find(m, a),
    can: (m, a) => !!find(m, a)?.slot.online,
    async toggle(m, a) {
      const f = find(m, a);
      if (!f) return false;
      const on = !pinned(m, a);
      return makeOps(services).run(f.slot, (v) => (on ? withPin(v, f.key, Date.now()) : withUnpin(v, f.key)));
    },
  };
}

/** Keeps the pin state fresh on every tab: reads each machine's document, on its change events and every 20 s. Renders nothing. */
export function PinsSync() {
  const { machines, chats } = useServices();
  useSubscription(machines);
  const slots = slotsOf(machines.list());
  const key = slots.map((s) => `${s.name}:${s.online ? 1 : 0}`).join(",");
  useEffect(() => {
    const now = () => slotsOf(machines.list());
    const read = () => { for (const s of now()) void chats.readDoc(s); };
    read();
    const t = setInterval(read, DOC_POLL_MS);
    const off = chats.watch(now);
    return () => { clearInterval(t); off(); };
  }, [key]);
  return null;
}
