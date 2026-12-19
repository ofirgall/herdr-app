import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { documentVisibility, locate, originOf, programOf, statusWord, type VisibilitySource } from "../../core";
import { prsByBranch } from "@herdr/agent-model/pull-requests.js";
import { findPr } from "../../model/prs";
import { CardPagerRow, pagerProps, useCardPager } from "../card-pager";
import { Icon, StatusMark } from "../components";
import { agentBranch } from "../git";
import { openAgentSheet, useWatching } from "../sheets/AgentSheet";
import { openPrSheet } from "../sheets/PrSheet";
import { openTextSheet } from "../sheets/TextSheet";
import { useSubscription } from "../hooks";
import { QUICK_REPLIES, type BarKey } from "../keys";
import type { Route } from "../route";
import { conversationHref, hrefOf } from "../route";
import { conversationAvailable } from "../open-agent";
import { useServices } from "../services";
import { usePins } from "../use-pins";
import { FONT_MAX, FONT_MIN } from "../xterm-view";
import { TerminalController, type ControllerState, type TermView } from "../terminal-controller";

/** Makes the drawing side; the app uses xterm.js, tests a fake. */
export type ViewFactory = (parent: HTMLElement) => TermView & { dispose(): void; onData?(cb: (d: string) => void): void; onBinary?(cb: (d: string) => void): void; focus?(): void; visibleText?(): string; fontSize?: number; setFontSize?(px: number): number };

/** Long-press on the output (ms) and how far a finger may drift before it is a scroll or a selection. */
export const TEXT_PRESS_MS = 500;
const TEXT_PRESS_SLOP = 10;

/** The text of the screen as shown (wrapped rows joined), from the view or, for xterm, its buffer. */
export function visibleText(view: ReturnType<ViewFactory>): string {
  if (view.visibleText) return view.visibleText();
  const term = (view as unknown as { term?: { buffer: { active: any }; rows: number } }).term;
  const buf = term?.buffer.active;
  if (!term || !buf) return "";
  const rows = term.rows;
  const out: string[] = [];
  for (let y = buf.viewportY; y < buf.viewportY + rows; y++) {
    const line = buf.getLine(y);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && out.length) out[out.length - 1] += text; else out.push(text);
  }
  return out.join("\n");
}

export interface TerminalScreenProps {
  machineId: string;
  address: string;
  back: Route;
  createView: ViewFactory;
  visibility?: VisibilitySource;
}

const BAR: { key: BarKey | "ctrl" | "paste"; label: string | (() => any); aria: string }[] = [
  { key: "esc", label: "esc", aria: "Escape" },
  { key: "tab", label: "tab", aria: "Tab" },
  { key: "ctrl", label: "ctrl", aria: "Control (applies to the next key)" },
  { key: "up", label: Icon.up, aria: "Up" },
  { key: "down", label: Icon.down, aria: "Down" },
  { key: "left", label: Icon.left, aria: "Left" },
  { key: "right", label: Icon.right, aria: "Right" },
  { key: "ctrl-c", label: "^C", aria: "Control C" },
  { key: "paste", label: "paste", aria: "Paste" },
];

/** Keeps `--vvh` at the visual viewport's height, so the key bar sits above the phone keyboard. */
function trackViewport(onChange: () => void): () => void {
  const vv = window.visualViewport;
  let frame = 0;
  const update = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      document.documentElement.style.setProperty("--vvh", `${Math.round(vv?.height ?? window.innerHeight)}px`);
      // Let the layout settle before measuring.
      requestAnimationFrame(onChange);
    });
  };
  update();
  vv?.addEventListener("resize", update);
  window.addEventListener("resize", update);
  window.addEventListener("orientationchange", update);
  return () => {
    cancelAnimationFrame(frame);
    vv?.removeEventListener("resize", update);
    window.removeEventListener("resize", update);
    window.removeEventListener("orientationchange", update);
    document.documentElement.style.removeProperty("--vvh");
  };
}

export function TerminalScreen({ machineId, address, back, createView, visibility }: TerminalScreenProps) {
  const services = useServices();
  const { machines, clipboard } = services;
  useSubscription(machines);
  const session = machines.get(machineId);
  // Reading the host's agents here redraws the header when the conversation becomes (un)available.
  services.hostData?.agents?.value;
  const hasConversation = conversationAvailable(services, machineId, address);
  const watch = useWatching(machineId, address);
  const host = useRef<HTMLDivElement>(null);
  const ctl = useRef<TerminalController | null>(null);
  const zoomView = useRef<ReturnType<ViewFactory> | null>(null);
  const [fontPx, setFontPx] = useState<number | null>(null);
  const zoomPx = useRef<number | null>(null);
  const [cs, setCs] = useState<ControllerState>({ attached: false, ctrl: false });
  const vis = useMemo(() => visibility ?? documentVisibility(), [visibility]);
  // What it was called while live: the header keeps it after the program ends.
  const known = useRef<{ program?: string; place?: string }>({});

  useEffect(() => {
    if (!session || !host.current) return;
    const view = createView(host.current);
    const c = new TerminalController({ session, address, view, visibility: vis, onChange: setCs });
    ctl.current = c;
    zoomView.current = view;
    setFontPx(view.setFontSize ? view.fontSize ?? null : null);
    view.onData?.((d) => c.fromTerminal(d));
    view.onBinary?.((d) => c.fromTerminalBinary(d));
    // Typing on the terminal: what it emits now is the person's, not an engine reply.
    const el = host.current;
    const mark = () => c.userActivity();
    const kinds = ["keydown", "beforeinput", "input", "compositionend", "paste", "pointerdown", "wheel"];
    for (const k of kinds) el.addEventListener(k, mark, true);
    // Long-press on the output: URLs, paths and lines of the screen in a sheet.
    let press: ReturnType<typeof setTimeout> | undefined;
    let from: { x: number; y: number } | null = null;
    const cancelPress = () => { clearTimeout(press); press = undefined; from = null; };
    const openText = () => {
      cancelPress();
      const lay = machines.get(machineId)?.state.layout;
      openTextSheet({ text: visibleText(view), machineId, ...(lay ? { layout: lay } : {}), onPaste: (t) => c.paste(t) });
    };
    const onDown = (e: Event) => {
      const p = e as PointerEvent;
      if (p.isPrimary === false) return;
      cancelPress();
      from = { x: p.clientX ?? 0, y: p.clientY ?? 0 };
      press = setTimeout(openText, TEXT_PRESS_MS);
    };
    const onMove = (e: Event) => {
      const p = e as PointerEvent;
      if (from && Math.hypot((p.clientX ?? 0) - from.x, (p.clientY ?? 0) - from.y) > TEXT_PRESS_SLOP) cancelPress();
    };
    const onMenu = (e: Event) => { e.preventDefault(); openText(); };
    // Pinch: two fingers change the text size in step with their distance; the terminal refits when it changes.
    let pinch: { dist: number; size: number } | null = null;
    const gap = (t: TouchList) => Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2 && view.setFontSize) { cancelPress(); pinch = { dist: gap(e.touches), size: view.fontSize ?? 13 }; } else pinch = null;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2 || !view.setFontSize) return;
      e.preventDefault();
      const n = view.setFontSize(pinch.size * (gap(e.touches) / pinch.dist));
      if (n !== zoomPx.current) { zoomPx.current = n; setFontPx(n); c.viewportChanged(); }
    };
    const onTouchEnd = () => { pinch = null; };
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd);
    el.addEventListener("touchcancel", onTouchEnd);
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    for (const k of ["pointerup", "pointercancel", "pointerleave"]) el.addEventListener(k, cancelPress);
    el.addEventListener("contextmenu", onMenu);
    c.start();
    const stopVv = trackViewport(() => c.viewportChanged());
    // The terminal's box changes with rotation, the keyboard, and the bars below it.
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => c.viewportChanged()) : undefined;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      stopVv();
      cancelPress();
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
      zoomView.current = null;
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      for (const k of ["pointerup", "pointercancel", "pointerleave"]) el.removeEventListener(k, cancelPress);
      el.removeEventListener("contextmenu", onMenu);
      for (const k of kinds) el.removeEventListener(k, mark, true);
      c.dispose();
      ctl.current = null;
      view.dispose();
    };
  }, [session, address, createView, vis]);

  const zoom = (delta: number) => {
    const v = zoomView.current;
    if (!v?.setFontSize) return;
    const n = v.setFontSize((v.fontSize ?? 13) + delta);
    zoomPx.current = n;
    setFontPx(n);
    ctl.current?.viewportChanged();
  };

  const pager = useCardPager("terminal", machineId, address);

  if (!session) {
    return (
      <div class="screen">
        <div class="topbar"><a class="back" href={hrefOf(back)} aria-label="Back">{Icon.back()}</a><h1>Terminal</h1><span class="spacer" /></div>
        <div class="empty"><div class="big">This machine is gone</div><div>It was removed from this phone.</div></div>
      </div>
    );
  }

  const st = session.state;
  const record = st.terminals.find((t) => t.address === address);
  const row = st.rows.find((r) => r.address === address);
  const where = locate(st.layout, address);
  const program = row?.program || (record ? programOf(record) : "") || record?.title || known.current.program || "terminal";
  const place = where?.space.name || row?.place || known.current.place || "";
  if (record) known.current = { program, place };
  const word = record ? statusWord(record.status) ?? "" : "";
  const connected = st.status.kind === "connected";
  const closed = cs.closed;
  const needsYou = row?.group === "needs-you" && !closed;
  const inputOff = !!closed || !cs.attached;
  const pins = usePins();
  const pinned = pins.pinned(machineId, address);
  const branch = agentBranch(address);
  const pr = branch ? prsByBranch(st.prs).get(branch) : undefined;
  const prSlug = pr ? findPr(st.prs, pr.number)?.slug : undefined;
  let note = "";
  if (!closed) {
    if (!connected) note = st.status.kind === "connecting" ? "Connecting…" : "Reconnecting…";
    else if (cs.error) note = cs.error;
    else if (!cs.attached) note = "Attaching…";
  }

  const press = (k: (typeof BAR)[number]["key"]) => {
    const c = ctl.current;
    if (!c) return;
    if (k === "ctrl") c.ctrl.toggle();
    else if (k === "paste") clipboard.readText().then((t) => c.paste(t), () => {});
    else c.barKey(k);
  };

  return (
    <div class="term-screen">
      <header class="term-head" {...pagerProps(pager)}>
        <a class="back" href={hrefOf(back)} aria-label="Back">{Icon.back()}</a>
        <div class="titles">
          <div class="t1">{place ? `${place} · ${program}` : program}</div>
          <div class="t2">
            {row ? <StatusMark group={row.group} /> : null}
            {/* A forwarded address already names its machine (`mb-air/t3`). */}
            <span>{originOf(address) ? address : `${session.config.name}/${address}`}{word ? ` · ${word}` : ""}</span>
            {branch ? <span class="t2-branch">· {branch}</span> : null}
            {pr && prSlug ? (
              <button class="t2-pr" aria-label={`Pull request ${pr.number}`} onClick={() => openPrSheet({ machineId, repo: prSlug, number: pr.number })}>#{pr.number}</button>
            ) : null}
          </div>
        </div>
        {hasConversation ? <a class="convbtn" href={conversationHref(machineId, address)} aria-label="Conversation">Conversation</a> : null}
        {watch.watching || watch.can ? (
          <button class={`watchbtn ${watch.watching ? "on" : ""}`} aria-label={watch.watching ? "Stop watching" : "Notify when its command finishes"} aria-pressed={watch.watching}
            disabled={!watch.can} onClick={() => void watch.toggle()}>
            {Icon.bell()}
          </button>
        ) : null}
        {record ? (
          <button class="morebtn" aria-label="Agent actions" onClick={() => openAgentSheet({ machineId, address, from: "terminal" })}>{Icon.more()}</button>
        ) : null}
        {row && pins.pinnable(machineId, address) ? (
          <button class={`pinbtn ${pinned ? "on" : ""}`} aria-label={pinned ? "Unpin" : "Pin"} aria-pressed={pinned} disabled={!connected || !pins.can(machineId, address)}
            onClick={() => void pins.toggle(machineId, address)}>
            {Icon.pin(pinned)}
          </button>
        ) : <span class="spacer" />}
      </header>
      <CardPagerRow pager={pager} />
      <div class="term-body" ref={host}>
        {note ? <div class="term-note" role="status">{note}</div> : null}
        {fontPx !== null ? (
          <div class="term-zoom" role="group" aria-label="Text size">
            <button aria-label="Smaller text" disabled={fontPx <= FONT_MIN} onPointerDown={(e) => e.preventDefault()} onClick={() => zoom(-1)}>A−</button>
            <button aria-label="Larger text" disabled={fontPx >= FONT_MAX} onPointerDown={(e) => e.preventDefault()} onClick={() => zoom(1)}>A+</button>
          </div>
        ) : null}
      </div>
      {closed ? <div class="term-closed" role="status"><span class="dot" />{closed}</div> : null}
      {needsYou ? (
        <div class="quick" aria-label="Quick replies">
          {QUICK_REPLIES.map((q) => (
            <button key={q} disabled={inputOff} onPointerDown={(e) => e.preventDefault()} onClick={() => ctl.current?.quickReply(q)}>{q}</button>
          ))}
        </div>
      ) : null}
      <div class="keybar" role="toolbar" aria-label="Extra keys">
        {BAR.map((b) => (
          <button
            key={b.key}
            aria-label={b.aria}
            data-key={b.key}
            class={b.key === "ctrl" && cs.ctrl ? "latched" : ""}
            aria-pressed={b.key === "ctrl" ? cs.ctrl : undefined}
            disabled={inputOff}
            // Keep the phone keyboard up: don't take focus from the terminal.
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => press(b.key)}
          >
            {typeof b.label === "string" ? b.label : b.label()}
          </button>
        ))}
      </div>
    </div>
  );
}
