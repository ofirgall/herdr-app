import type { ComponentChildren } from "preact";
import type { Group, MachineSession } from "../core";
import { useEffect, useRef } from "preact/hooks";
import { useSubscription } from "./hooks";
import { hrefOf, type Route } from "./route";
import { useSand } from "./anim";
import { openNewSheet } from "./sheets/NewSheet";
import { dismissToast, toast, toasts, type ToastItem } from "./toasts";
import { machineLabel } from "./machine-status";
import { useServices } from "./services";
import { useHostData } from "./use-host";

const svg = (d: ComponentChildren, extra = {}) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" {...extra}>{d}</svg>
);

export const Icon = {
  agents: () => svg(<><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></>),
  chats: () => svg(<path d="M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10l-4 4v-4a2 2 0 0 1-2-2z" />),
  spaces: () => svg(<><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>),
  machines: () => svg(<><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>),
  plus: () => svg(<path d="M12 5v14M5 12h14" />),
  back: () => svg(<path d="M15 18l-6-6 6-6" />),
  chevron: () => svg(<path d="M9 6l6 6-6 6" />, { class: "chev" }),
  more: () => svg(<><circle cx="5" cy="12" r="1.3" fill="currentColor" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /><circle cx="19" cy="12" r="1.3" fill="currentColor" /></>),
  pin: (filled = false) => svg(<path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6zM12 14v7" fill={filled ? "currentColor" : "none"} />, { class: "pin" }),
  check: () => svg(<path d="M5 12l5 5 9-10" />, { "stroke-width": 3 }),
  up: () => svg(<path d="M12 19V5M6 11l6-6 6 6" />),
  down: () => svg(<path d="M12 5v14M6 13l6 6 6-6" />),
  left: () => svg(<path d="M19 12H5M11 6l-6 6 6 6" />),
  right: () => svg(<path d="M5 12h14M13 6l6 6-6 6" />),
  gear: () => svg(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>),
  refresh: () => svg(<><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" /><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" /><path d="M21 3v5h-5M3 21v-5h5" /></>),
  share: () => svg(<><path d="M12 3v13M7 8l5-5 5 5" /><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" /></>, { class: "inline-icon" }),
  globe: () => svg(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" /></>, { class: "globe" }),
  external: () => svg(<><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></>),
  copy: () => svg(<><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a1 1 0 0 1 1-1h10" /></>),
  pr: () => svg(<><circle cx="6" cy="6" r="2.4" /><circle cx="6" cy="18" r="2.4" /><circle cx="18" cy="18" r="2.4" /><path d="M6 8.4v7.2M18 15.6V10a3 3 0 0 0-3-3h-3.5M14 4l-2.5 3L14 10" /></>),
  search: () => svg(<><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></>),
  branch: () => svg(<><circle cx="6" cy="5" r="2.2" /><circle cx="6" cy="19" r="2.2" /><circle cx="18" cy="8" r="2.2" /><path d="M6 7.2v9.6M18 10.2c0 4-6 3-12 7" /></>, { class: "ico" }),
  phone: () => svg(<><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></>, { class: "ico" }),
  monitor: () => svg(<><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>, { class: "ico" }),
  server: () => svg(<><rect x="3" y="4" width="18" height="7" rx="2" /><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M7 7.5h.01M7 16.5h.01" /></>, { class: "ico" }),
  robot: () => svg(<><rect x="4" y="8" width="16" height="11" rx="3" /><path d="M12 4v4M9 13h.01M15 13h.01" /></>, { class: "ico" }),
  review: () => svg(<><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></>, { class: "ico" }),
  bell: () => svg(<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></>),
};

const checkCircle = (filled: boolean) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="9.5" fill={filled ? "currentColor" : "none"} stroke="currentColor" stroke-width="2" />
    <path d="M7.6 12.4l3 3 5.8-6.4" fill="none" stroke={filled ? "var(--bg)" : "currentColor"} stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
);

/**
 * Status by shape (ux-spec 8.3): sand for working, a pulsing dot for needs-you, a filled check for
 * done, a hollow check for idle, `›_` for a plain terminal. `seed` offsets the sand frame.
 */
export function StatusMark({ group, seed }: { group: Group | "plain"; seed?: string }) {
  const label = group === "plain" ? "terminal" : group === "needs-you" ? "needs you" : group;
  const sand = useSand(seed);
  return (
    <span class={`mark ${group}`} role="img" aria-label={label}>
      {group === "working" ? sand : group === "needs-you" ? <span class="pulse" /> : group === "done" ? checkCircle(true) : group === "idle" ? checkCircle(false) : "›_"}
    </span>
  );
}

export function TabBar({ route }: { route: Route }) {
  const { machines } = useServices();
  useSubscription(machines);
  const blocked = machines.inbox().filter((r) => r.group === "needs-you").length;
  const item = (r: Route, label: string, icon: () => any, on: boolean, badge = 0) => (
    <a href={hrefOf(r)} class={on ? "active" : ""} aria-current={on ? "page" : undefined}>
      {icon()}
      <span>{label}</span>
      {badge > 0 ? <b class="badge" aria-label={`${badge} need you`}>{badge}</b> : null}
    </a>
  );
  const n = route.name;
  return (
    <nav class="tabbar" aria-label="Main">
      {item({ name: "agents" }, "Inbox", Icon.agents, n === "agents", blocked)}
      {item({ name: "chats" }, "Chats", Icon.chats, n === "chats")}
      <button class="plus" aria-label="New" onClick={() => openNewSheet()}><span class="plus-disc">{Icon.plus()}</span></button>
      {item({ name: "spaces" }, "Spaces", Icon.spaces, n === "spaces")}
      {item({ name: "prs" }, "PRs", Icon.pr, n === "prs")}
      {item({ name: "search" }, "Search", Icon.search, n === "search")}
    </nav>
  );
}

/** Connection state of every machine in one chip; opens Machines. */
export function MachineChip() {
  const { machines } = useServices();
  useSubscription(machines);
  const list = machines.list();
  const kinds = list.map((s) => s.state.status.kind);
  const tone = !list.length ? "" : kinds.some((k) => k !== "connected" && k !== "connecting") ? "bad" : kinds.some((k) => k === "connecting") ? "warn" : "ok";
  const text = list.length === 1 ? list[0]!.config.name : list.length ? `${list.length} machines` : "No machines";
  return (
    <a class="machine-chip" href={hrefOf({ name: "machines" })} aria-label={`${text}, machines`}>
      <span class={`chip-dot ${tone}`} data-tone={tone} />
      <span class="name">{text}</span>
    </a>
  );
}

/** A bottom sheet: grabber, scrolls inside, closes on scrim tap, Escape or a pull of the grabber (design D9). */
export function Sheet({ children, onClose, label }: { children: ComponentChildren; onClose?: () => void; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    el.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close.current?.(); };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      if (before && document.contains(before)) before.focus();
    };
  }, []);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const move = (dy: number) => { if (el.current) el.current.style.transform = dy > 0 ? `translateY(${dy}px)` : ""; };
  const grabber = {
    onPointerDown: (e: PointerEvent) => {
      drag.current = { y: e.clientY, dy: 0 };
      try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
    },
    onPointerMove: (e: PointerEvent) => {
      if (!drag.current) return;
      drag.current.dy = e.clientY - drag.current.y;
      move(drag.current.dy);
    },
    onPointerUp: () => {
      const d = drag.current;
      drag.current = null;
      if (d && d.dy > SHEET_DRAG_PX) close.current?.(); else move(0);
    },
    onPointerCancel: () => { drag.current = null; move(0); },
  };
  return (
    <div class="scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={el}>
        <div class="grabber" data-testid="grabber" {...grabber} />
        {children}
      </div>
    </div>
  );
}

/** Pull the grabber down this far (px) to close a sheet. */
export const SHEET_DRAG_PX = 80;

/** A value that copies on tap and toasts "Copied". */
export function Copyable({ value, label }: { value: string; label?: string }) {
  const { clipboard } = useServices();
  return (
    <button class="copyable" aria-label={`Copy ${label ?? value}`} onClick={() => { void clipboard.writeText(value).then(() => toast("Copied")); }}>
      <span class="label">{label ?? value}</span>
      {Icon.copy()}
    </button>
  );
}

/** Where toasts show: normal ones politely, errors assertively until dismissed. */
export function Toasts() {
  const list = toasts.value;
  const row = (t: ToastItem) => (
    <div class={`toast ${t.error ? "error" : ""}`} key={t.id}>
      <span class="text">{t.text}</span>
      {t.action ? <button onClick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button> : null}
      {t.error ? <button aria-label="Dismiss" onClick={() => dismissToast(t.id)}>✕</button> : null}
    </div>
  );
  return (
    <div class="toasts">
      <div aria-live="polite" role="status" class="toast-region">{list.filter((t) => !t.error).map(row)}</div>
      <div aria-live="assertive" role="alert" class="toast-region">{list.filter((t) => t.error).map(row)}</div>
    </div>
  );
}

/** Slim notes for machines that are not connected (Agents and Spaces). */
export function MachineBanners({ sessions }: { sessions: MachineSession[] }) {
  const { problems } = useServices();
  const down = sessions.filter((s) => s.state.status.kind !== "connected");
  if (!down.length) return null;
  return (
    <>
      {down.map((s) => {
        const l = machineLabel(s.state.status, s.state.version, problems.value[s.config.id]);
        const text = s.state.status.kind === "error" && !l.hostKeyChanged && !l.keyNotAuthorized ? "Can't connect" : l.text;
        return (
          <a class="banner" href={hrefOf({ name: "machines" })} key={s.config.id}>
            <span class={`dot ${l.tone}`} />
            <span><strong style="color: var(--text)">{s.config.name}</strong> · {text}</span>
          </a>
        );
      })}
    </>
  );
}

/**
 * One quiet line above the tab bar while the paired host does not answer: the tree and everything
 * read from the core keep working, and what needs the host says so itself (design D11).
 */
export function HostBanner() {
  const data = useHostData();
  const state = data?.state.value;
  if (state !== "down" && state !== "unsupported") return null;
  const text = state === "unsupported" ? "Your computer's Herdr host is too old for agent text, git state and new spaces." : "Your computer's Herdr host isn't answering: agent text, git state and new spaces are off.";
  return <div class="host-banner" role="status" data-state={state}><span class="dot bad" />{text}</div>;
}
