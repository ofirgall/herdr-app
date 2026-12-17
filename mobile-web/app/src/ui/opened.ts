/**
 * "Opened on this phone" (design D4): a space the computer marks new (a terminal of it carries
 * `herdr.fresh`) stops being "new" on the phone once its Space screen or one of its terminals was
 * opened here. Only spaces that are new now are recorded; the phone never writes `herdr.fresh`.
 */
import { isFresh } from "@herdr/agent-model/adoption.js";
import { useEffect } from "preact/hooks";
import { targetKey, type MachineManager, type MachineSession } from "../core";
import { useRoute, useSubscription } from "./hooks";
import type { Route } from "./route";
import { useServices } from "./services";

export interface OpenedTarget { scope: string; spaceId: string }

/** The new space a route opens, with the store scope that records it; null when it opens none. */
export function openedTarget(route: Route, machines: Pick<MachineManager, "get" | "resolve">): OpenedTarget | null {
  let session: MachineSession | undefined;
  let match: (sp: MachineSession["state"]["layout"]["spaces"][number]) => boolean;
  if (route.name === "space") {
    session = machines.get(route.machineId);
    match = (sp) => sp.id === route.spaceId;
  } else if (route.name === "terminal") {
    const hit = machines.resolve(route.machineId, route.address);
    session = hit?.session;
    const address = hit?.address ?? route.address;
    match = (sp) => sp.tabs.some((t) => t.terminals.includes(address));
  } else {
    return null;
  }
  if (!session) return null;
  const { layout, terminals } = session.state;
  const sp = layout.spaces.find(match);
  if (!sp) return null;
  const fresh = new Set(terminals.filter((t) => isFresh(t.labels)).map((t) => t.address));
  if (!sp.tabs.some((t) => t.terminals.some((a) => fresh.has(a)))) return null;
  return { scope: targetKey(session.config.id, sp.machine), spaceId: sp.id };
}

/** Mount once in the app: records the new space the current route opens. */
export function RecordOpened() {
  const { machines, store } = useServices();
  const route = useRoute();
  useSubscription(machines);
  const t = openedTarget(route, machines);
  const key = t ? `${t.scope}\0${t.spaceId}` : "";
  useEffect(() => { if (t) store.layout.markOpened(t.scope, t.spaceId); }, [key]);
  return null;
}
