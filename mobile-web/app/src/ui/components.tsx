import type { ComponentChildren } from "preact";
import type { Group, MachineSession } from "../core";
import { hrefOf, type Route } from "./route";
import { machineLabel } from "./machine-status";
import { useServices } from "./services";

const svg = (d: ComponentChildren, extra = {}) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" {...extra}>{d}</svg>
);

export const Icon = {
  agents: () => svg(<><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></>),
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
  bell: () => svg(<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></>),
};

/** Needs-you, working, done, idle; or a plain terminal (no status word). */
export function StatusMark({ group }: { group: Group | "plain" }) {
  const label = group === "plain" ? "terminal" : group === "needs-you" ? "needs you" : group;
  return (
    <span class={`mark ${group}`} role="img" aria-label={label}>
      {group === "done" ? Icon.check() : null}
    </span>
  );
}

export function TabBar({ route }: { route: Route }) {
  const item = (r: Route, label: string, icon: () => any, cls = "") => (
    <a href={hrefOf(r)} class={`${route.name === r.name ? "active" : ""} ${cls}`} aria-current={route.name === r.name ? "page" : undefined}>
      {icon()}
      <span>{label}</span>
    </a>
  );
  return (
    <nav class="tabbar" aria-label="Main">
      {item({ name: "agents" }, "Agents", Icon.agents)}
      {item({ name: "spaces" }, "Spaces", Icon.spaces)}
      {item({ name: "machines" }, "Machines", Icon.machines)}
      {item({ name: "new" }, "New", Icon.plus, "new")}
    </nav>
  );
}

export function Sheet({ children, onClose, label }: { children: ComponentChildren; onClose?: () => void; label: string }) {
  return (
    <div class="scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label={label}>{children}</div>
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
