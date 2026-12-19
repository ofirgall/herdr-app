/**
 * An agent's conversation (design D5): the viewer's embedded conversation in its phone layout, mounted lazily,
 * reading and writing through the paired host's proxy. The embed scrolls the window and fixes its own header and
 * sheets, so this screen has no scrolling ancestor and no tab bar. Its own bar above is a plain `div`: the embed
 * measures the document's first `<header>`.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { locate, originOf, programOf, statusWord } from "../../core";
import { Icon, StatusMark } from "../components";
import { createConversationTransport } from "../conversation-transport";
import { loadEmbed, type Unmount } from "../conversation-embed";
import { longPress, useSubscription } from "../hooks";
import { CardPagerRow, pagerProps, useCardPager } from "../card-pager";
import { agentTarget } from "../open-agent";
import { hrefOf, navigate, terminalHref, type Route } from "../route";
import { useServices } from "../services";
import { openAgentSheet } from "../sheets/AgentSheet";
import { toast } from "../toasts";
import { useHostData } from "../use-host";
import "../styles/conversation.css";

export interface ConversationScreenProps {
  machineId: string;
  address: string;
  /** `?ask=<id>`: open that ask's form. */
  ask?: string;
  back: Route;
  /** The Terminal screen is open as a layer above: the conversation stays mounted, hidden from touch and readers. */
  covered?: boolean;
  /** Waits for the host's first snapshot this long before opening the terminal instead (ms). */
  waitMs?: number;
}

const WHY: Record<string, (machine: string) => string> = {
  "not-claude": () => "This agent isn't Claude, so it has no conversation.",
  "no-session": () => "Claude hasn't started a session in this terminal yet.",
  "no-mdp": (m) => `The conversation viewer (mdp) isn't installed on ${m}.`,
  unreachable: (m) => `The conversation viewer on ${m} isn't reachable.`,
};

export function ConversationScreen({ machineId, address, ask, back, covered, waitMs = 6000 }: ConversationScreenProps) {
  const services = useServices();
  const { machines, host } = services;
  useSubscription(machines);
  const data = useHostData();
  const loaded = data?.loaded.value;
  const target = agentTarget(services, data, machineId, address);
  const fact = target?.summary?.conversation;
  const session = machines.get(machineId);

  // `wait`: the host has not answered yet; `ok`: show it; `terminal`: nothing to show here.
  const everOk = useRef(false);
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (loaded || !data) return undefined;
    const t = setTimeout(() => setTimedOut(true), waitMs);
    return () => clearTimeout(t);
  }, [loaded, data]);
  const available = fact?.available === true;
  if (available) everOk.current = true;
  const state: "wait" | "ok" | "terminal" = everOk.current ? "ok" : !data || !session ? "terminal" : !loaded ? (timedOut ? "terminal" : "wait") : available ? "ok" : "terminal";
  useEffect(() => { if (state === "terminal" && session) navigate(terminalHref(machineId, address), true); }, [state, machineId, address, !!session]);

  const el = useRef<HTMLDivElement>(null);
  const handle = useRef<Unmount | null>(null);
  const [failed, setFailed] = useState("");
  const [update, setUpdate] = useState(false);
  const [offline, setOffline] = useState(false);
  const latest = useRef({ back, machineId, address, ask });
  latest.current = { back, machineId, address, ask };
  const goTerminal = () => navigate(terminalHref(latest.current.machineId, latest.current.address));
  const sheet = () => openAgentSheet({ machineId: latest.current.machineId, address: latest.current.address, from: "terminal" });
  const press = useRef(longPress(() => sheet())).current;
  const pager = useCardPager("conversation", machineId, address, () => press.onPointerCancel());

  const retarget = useRef<((id: string) => void) | null>(null);
  useEffect(() => { if (ask) retarget.current?.(ask); }, [ask]);
  const mountKey = state === "ok" && target ? `${target.machine}\0${target.address}` : "";
  useEffect(() => {
    if (!mountKey || !el.current || !target) return undefined;
    let dead = false;
    let seen = false;
    let wantAsk = latest.current.ask;
    let asksNow: { id: string }[] = [];
    let settle: ReturnType<typeof setTimeout> | undefined;
    let ended: { by?: string; outcome?: string } | undefined;
    // `?ask=<id>`: open that ask's form through the embed's `openAsk`; when it is not open, say where it went.
    const evaluate = () => {
      if (!wantAsk) return;
      // `openAsk` is false when the ask is not open (yet): wait for it to arrive while the stream settles, else say where it went.
      if (handle.current?.openAsk(wantAsk)) {
        wantAsk = undefined;
        clearTimeout(settle);
        return;
      }
      if (!seen) return;
      // Give the first index a moment, then say so.
      clearTimeout(settle);
      settle = setTimeout(() => {
        if (dead || !wantAsk) return;
        wantAsk = undefined;
        const outcome = ended?.outcome ?? "";
        toast(/cancel|interrupt/i.test(outcome) ? "This ask was cancelled" : /session|end/i.test(outcome) ? "The session ended" : ended?.by === "phone" ? "Answered from this phone" : "Answered on the computer");
      }, 1500);
    };
    retarget.current = (id) => { wantAsk = id; ended = undefined; evaluate(); };
    const transport = createConversationTransport({
      machine: target.machine, address: target.address, token: () => host.pairing.get()?.token ?? null, fetch: (i, init) => host.api.raw(i, init),
      onEvent: (type, text) => {
        if (type !== "ask-done" || !wantAsk) return;
        try { const d = JSON.parse(text) as { id?: string; by?: string; outcome?: string }; if (d.id === wantAsk) ended = d; } catch { /* not ours */ }
      },
    });
    void loadEmbed().then(({ mountConversation }) => {
      if (dead || !el.current) return;
      try {
        const h = mountConversation(el.current, {
          session: `${target.machine}/${target.address}`,
          transport,
          layout: "phone",
          actions: [
            { id: "back", label: "Back", placement: "start", onClick: () => navigate(latest.current.back) },
            { id: "terminal", label: "Terminal", title: "Open the terminal", onClick: goTerminal },
            { id: "more", label: "⋯", title: "Agent actions", onClick: sheet },
          ],
          on: {
            ask: (asks) => { asksNow = asks; evaluate(); },
            status: (st) => { if (st === "live") { seen = true; evaluate(); } setOffline(st === "offline" || st === "missing"); },
            update: () => setUpdate(true),
          },
        });
        handle.current = h;
        evaluate(); // an `ask` callback during mount came before the handle existed
      } catch (e) {
        setFailed(e instanceof Error ? e.message : String(e));
      }
    }, (e) => setFailed(`The conversation view could not be loaded: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      dead = true;
      clearTimeout(settle);
      retarget.current = null;
      handle.current?.();
      handle.current = null;
    };
  }, [mountKey]);

  if (!session) {
    return (
      <div class="screen">
        <div class="topbar"><a class="back" href={hrefOf(back)} aria-label="Back">{Icon.back()}</a><h1>Conversation</h1><span class="spacer" /></div>
        <div class="empty"><div class="big">This machine is gone</div><div>It was removed from this phone.</div></div>
      </div>
    );
  }
  const st = session.state;
  const record = st.terminals.find((t) => t.address === address);
  const row = st.rows.find((r) => r.address === address);
  const where = locate(st.layout, address);
  const program = row?.program || (record ? programOf(record) : "") || "claude";
  const place = where?.space.name || row?.place || "";
  const word = record ? statusWord(record.status) ?? "" : "";
  const machineName = target?.machine ?? session.config.name;
  const connected = st.status.kind === "connected";
  const note = !connected ? `${machineName} is not reachable`
    : update ? "Update needed: this app and the viewer on the computer speak different versions."
    : failed ? failed
    : everOk.current && fact && !fact.available ? (WHY[fact.reason]?.(machineName) ?? "The conversation isn't available.")
    : everOk.current && !data?.loaded.value ? "Your computer's Herdr host isn't answering"
    : offline && state === "ok" ? `${machineName} is not reachable`
    : "";
  return (
    <div class={`conv-screen${covered ? " covered" : ""}`} aria-hidden={covered ? "true" : undefined} inert={covered || undefined}>
      <div class="conv-bar" {...pagerProps(pager)}
        onPointerDown={(e) => { if (!(e.target as HTMLElement).closest("button, a")) press.onPointerDown(); pager?.handlers.onPointerDown(e); }}
        onPointerUp={(e) => { press.onPointerUp(); pager?.handlers.onPointerUp(e); }} onPointerLeave={press.onPointerLeave}
        onPointerCancel={(e) => { press.onPointerCancel(); pager?.handlers.onPointerCancel(e); }} onContextMenu={press.onContextMenu}>
        <a class="back" href={hrefOf(back)} aria-label="Back">{Icon.back()}</a>
        <div class="titles">
          <div class="t1">{place ? `${place} · ${program}` : program}</div>
          <div class="t2">
            {row ? <StatusMark group={row.group} /> : null}
            <span>{originOf(address) ? address : `${session.config.name}/${address}`}{word ? ` · ${word}` : ""}</span>
          </div>
        </div>
        <button class="morebtn" aria-label="Agent actions" onClick={sheet}>{Icon.more()}</button>
      </div>
      <CardPagerRow pager={pager} />
      {note ? (
        <div class="conv-note" role="status">
          <span>{note}</span>
          <button class="btn" onClick={goTerminal}>Terminal</button>
        </div>
      ) : null}
      {state === "wait" ? <div class="conv-wait" role="status">Opening the conversation…</div> : null}
      <div class="conv-embed" ref={el} />
    </div>
  );
}
