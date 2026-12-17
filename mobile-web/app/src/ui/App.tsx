import { useEffect, useMemo, useRef } from "preact/hooks";
import { OPEN_MESSAGE } from "../sw/handlers";
import { HostBanner, MachineChip, Sheet, TabBar, Toasts } from "./components";
import { HostWiring } from "./host-wiring";
import { PinsSync } from "./use-pins";
import { closeSheet, sheets } from "./sheets";
import { InfoButton } from "./info";
import { RecordOpened } from "./opened";
import { useRoute, useSubscription } from "./hooks";
import { isTopLevel, navigate, type Route } from "./route";
import { ServicesContext, useServices, type Services } from "./services";
import { AddMachineScreen } from "./screens/AddMachine";
import { AgentsScreen } from "./screens/Agents";
import { ChatsScreen } from "./screens/Chats";
import { MachinesScreen } from "./screens/Machines";
import { NewAgentScreen } from "./screens/NewAgent";
import { PairScreen } from "./screens/Pair";
import { PrsScreen } from "./screens/Prs";
import { SearchScreen } from "./screens/Search";
import { SpaceScreen } from "./screens/Space";
import { ArrangeScreen } from "./screens/Arrange";
import { ChatScreen } from "./screens/Chat";
import { NewSpaceScreen } from "./screens/NewSpace";
import { SettingsScreen } from "./screens/Settings";
import { WelcomeScreen } from "./screens/Welcome";
import { SpacesScreen } from "./screens/Spaces";
import { ConversationScreen } from "./screens/Conversation";
import { TerminalScreen, type ViewFactory } from "./screens/Terminal";
import { WebScreen } from "./screens/Web";

export function App({ services, createView }: { services: Services; createView: ViewFactory }) {
  return (
    <ServicesContext.Provider value={services}>
      <Screens createView={createView} />
      <SheetHost />
      <Toasts />
      <HostKeyPrompt />
      <NotificationSync />
      <StartRefresh />
      <RecordOpened />
      <HostWiring />
      <PinsSync />
    </ServicesContext.Provider>
  );
}

function Screens({ createView }: { createView: ViewFactory }) {
  const route = useRoute();
  const { demo, store, host, machines } = useServices();
  useSubscription(store);
  useSubscription(host.pairing);
  // Back from a terminal goes to the list it was opened from.
  const lastList = useRef<Route>({ name: "chats" });
  if (isTopLevel(route)) lastList.current = route;
  // First run: no machines and no pairing.
  const fresh = !store.list().length && !host.pairing.paired;
  const toWelcome = fresh && isTopLevel(route);
  useEffect(() => { if (toWelcome) navigate({ name: "welcome" }, true); }, [toWelcome]);
  // A terminal link (a tapped notification) names a machine by id, `host:<name>` or name; resolve it once per link.
  const termKey = route.name === "terminal" ? `${route.machineId}\0${route.address}` : "";
  const term = useMemo(() => (route.name === "terminal" ? machines.resolve(route.machineId, route.address) : undefined), [termKey]);
  // A conversation stays mounted while its terminal is open above it (design D5): the window's scroll, and with it the
  // conversation's place, is untouched. The terminal route of the same agent keeps it; any other route drops it.
  const conv = useRef<{ machineId: string; address: string; ask?: string } | null>(null);
  if (route.name === "conversation") {
    const hit = machines.resolve(route.machineId, route.address);
    conv.current = { machineId: hit?.session.config.id ?? route.machineId, address: hit?.address ?? route.address, ...(route.ask ? { ask: route.ask } : {}) };
  } else if (route.name === "terminal") {
    const id = term?.session.config.id ?? route.machineId;
    const addr = term?.address ?? route.address;
    if (conv.current && !(conv.current.machineId === id && conv.current.address === addr)) conv.current = null;
  } else conv.current = null;
  let screen;
  switch (route.name) {
    case "chats": screen = <ChatsScreen />; break;
    case "agents": screen = <AgentsScreen />; break;
    case "spaces": screen = <SpacesScreen focus={route.focus} />; break;
    case "tree": screen = <SpacesScreen key={`${route.machineId}/${route.spaceId}`} root={{ machineId: route.machineId, spaceId: route.spaceId }} />; break;
    case "prs": screen = <PrsScreen />; break;
    case "search": screen = <SearchScreen />; break;
    case "space": screen = <SpaceScreen key={`${route.machineId}/${route.spaceId}`} machineId={route.machineId} spaceId={route.spaceId} />; break;
    case "arrange": screen = <ArrangeScreen />; break;
    case "chat": screen = <ChatScreen key={`${route.machineId}/${route.id}`} machineId={route.machineId} id={route.id} />; break;
    case "new-space": screen = <NewSpaceScreen machineId={route.machineId} on={route.on} group={route.group} folder={route.folder} />; break;
    case "new": screen = <NewAgentScreen />; break;
    case "machines": screen = <MachinesScreen />; break;
    case "add-machine": screen = <AddMachineScreen />; break;
    case "welcome": screen = <WelcomeScreen />; break;
    case "pair": screen = <PairScreen />; break;
    case "settings": screen = <SettingsScreen />; break;
    case "web":
      screen = <WebScreen key={`${route.machineId}/${route.blockId}`} machineId={route.machineId} blockId={route.blockId} back={lastList.current} />;
      break;
    case "terminal": {
      const machineId = term?.session.config.id ?? route.machineId;
      const address = term?.address ?? route.address;
      const over = conv.current;
      // Opened from its conversation: a fixed layer above it, whose back goes to the conversation.
      const back: Route = over ? { name: "conversation", machineId, address } : lastList.current;
      const t = <TerminalScreen key={`${machineId}/${address}`} machineId={machineId} address={address} back={back} createView={createView} />;
      screen = over ? <div class="term-layer">{t}</div> : t;
      break;
    }
  }
  if (toWelcome) screen = <WelcomeScreen />;
  const kept = conv.current;
  const base = kept
    ? <ConversationScreen key={`${kept.machineId}/${kept.address}`} machineId={kept.machineId} address={kept.address} ask={route.name === "conversation" ? kept.ask : undefined} back={lastList.current} covered={route.name === "terminal"} />
    : null;
  return (
    <>
      {base}
      {route.name === "conversation" ? null : screen}
      {isTopLevel(route) && !toWelcome ? <TabBar route={route} /> : null}
      {isTopLevel(route) && !toWelcome ? <MachineChip /> : null}
      {isTopLevel(route) && !toWelcome ? <HostBanner /> : null}
      {isTopLevel(route) || toWelcome || route.name === "welcome" || route.name === "settings" ? <InfoButton /> : null}
      {demo && (isTopLevel(route) || route.name === "welcome" || route.name === "pair" || route.name === "settings") ? <div class="demo-ribbon">DEMO</div> : null}
    </>
  );
}

/** The top of the sheet stack (design D9). */
function SheetHost() {
  const stack = sheets.value;
  return stack.length ? <>{stack[stack.length - 1]}</> : null;
}

/**
 * When the app opens or comes back to the front: once the machines have had a chance to connect,
 * close notifications of agents that no longer wait and set the badge (design D9). Also routes a
 * tapped notification's URL that the service worker passes to an open window.
 */
function NotificationSync() {
  const { machines, push } = useServices();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let off: (() => void) | undefined;
    const stopWaiting = () => { off?.(); off = undefined; clearTimeout(timer); };
    const run = () => {
      stopWaiting();
      const settled = () => machines.list().every((s) => s.state.status.kind !== "connecting");
      const go = () => { stopWaiting(); void push.sync(machines).catch(() => undefined); };
      if (settled()) return go();
      off = machines.subscribe(() => { if (settled()) go(); });
      timer = setTimeout(go, 8000);
    };
    run();
    const onVisible = () => { if (document.visibilityState === "visible") run(); };
    document.addEventListener("visibilitychange", onVisible);
    const sw = typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; url?: unknown } | null;
      if (d?.type !== OPEN_MESSAGE || typeof d.url !== "string") return;
      try { navigate(new URL(d.url, location.href).hash || "#/"); } catch { /* not a URL */ }
    };
    sw?.addEventListener("message", onMessage);
    return () => {
      stopWaiting();
      document.removeEventListener("visibilitychange", onVisible);
      sw?.removeEventListener("message", onMessage);
    };
  }, [machines, push]);
  return null;
}

/**
 * Once per start, a paired phone asks its computer for the machines again: entries stored for its
 * other machines by an earlier version (now reached through the computer's core) go.
 */
function StartRefresh() {
  const { host } = useServices();
  useEffect(() => { void host.refreshOnStart().catch(() => undefined); }, [host]);
  return null;
}

/** A saved machine without a pinned host key met one: Trust / Cancel. */
function HostKeyPrompt() {
  const { hostKeyAsk } = useServices();
  const ask = hostKeyAsk.value;
  if (!ask) return null;
  return (
    <Sheet label="Trust host key">
      <h2>Trust {ask.machineName}?</h2>
      <p>First connection to this machine. Check that the fingerprint matches its host key.</p>
      <div class="fp">{ask.fingerprint}</div>
      <div class="actions">
        <button class="btn" onClick={() => ask.answer(false)}>Cancel</button>
        <button class="btn primary" onClick={() => ask.answer(true)}>Trust</button>
      </div>
    </Sheet>
  );
}
