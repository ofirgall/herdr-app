import { useEffect, useState } from "preact/hooks";
import { applyUpdate, BUILD, sameBuild, serverBuild, type BuildInfo } from "../build-info";
import { Sheet } from "./components";

const when = (iso: string): string => {
  if (!iso) return "unknown";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};

/** How often the (i) asks the server for its build while the app is on screen. */
export const UPDATE_CHECK_MS = 5 * 60_000;

/**
 * Whether the server has another build than this one: asked on start, whenever the app comes
 * back to the screen, and every `everyMs` while it is shown. A failed check changes nothing.
 */
export function useUpdateAvailable(current: BuildInfo, fetchBuild: () => Promise<BuildInfo | null>, everyMs = UPDATE_CHECK_MS): boolean {
  const [newer, setNewer] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const b = await fetchBuild();
      if (alive && b) setNewer(!sameBuild(b, current));
    };
    void check();
    const timer = setInterval(() => void check(), everyMs);
    const onShow = () => { if (document.visibilityState === "visible") void check(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { alive = false; clearInterval(timer); document.removeEventListener("visibilitychange", onShow); };
  }, [current, fetchBuild, everyMs]);
  return newer;
}

const fetchServerBuild = () => serverBuild();

/** The (i) at the top right of the main screens: which build this is, and a way to get the newest. Glows blue when there is one. */
export function InfoButton({ current = BUILD, fetchBuild = fetchServerBuild, everyMs = UPDATE_CHECK_MS }: {
  current?: BuildInfo; fetchBuild?: () => Promise<BuildInfo | null>; everyMs?: number;
} = {}) {
  const [open, setOpen] = useState(false);
  const newer = useUpdateAvailable(current, fetchBuild, everyMs);
  return (
    <>
      <button class={newer ? "info-btn has-update" : "info-btn"} aria-label={newer ? "About this app, update available" : "About this app"} onClick={() => setOpen(true)}>i</button>
      {open ? <InfoSheet onClose={() => setOpen(false)} /> : null}
    </>
  );
}

type Check = { kind: "idle" } | { kind: "checking" } | { kind: "latest" } | { kind: "newer"; build: BuildInfo } | { kind: "unknown" };

export function InfoSheet({ onClose, current = BUILD, fetchBuild = () => serverBuild(), update = applyUpdate, reload = () => location.reload() }: {
  onClose: () => void; current?: BuildInfo; fetchBuild?: () => Promise<BuildInfo | null>; update?: () => Promise<void>; reload?: () => void;
}) {
  const [check, setCheck] = useState<Check>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setCheck({ kind: "checking" });
    const b = await fetchBuild();
    setCheck(!b ? { kind: "unknown" } : sameBuild(b, current) ? { kind: "latest" } : { kind: "newer", build: b });
  };
  useEffect(() => { void run(); }, []);
  const status =
    check.kind === "checking" ? "Checking for an update…"
    : check.kind === "latest" ? "This is the newest version."
    : check.kind === "newer" ? `A newer version is available: ${check.build.commit}${check.build.dirty ? " (modified)" : ""}, built ${when(check.build.time)}.`
    : check.kind === "unknown" ? "Couldn't check for an update."
    : "";
  return (
    <Sheet label="About this app" onClose={onClose}>
      <h2>Herdr</h2>
      <div class="kv"><span>Version</span><strong>{current.version}</strong></div>
      <div class="kv"><span>Built</span><span data-testid="build-time">{when(current.time)}</span></div>
      <div class="kv"><span>Commit</span><span class="mono">{current.commit || "unknown"}{current.dirty ? " (modified)" : ""}</span></div>
      <div class="kv"><span>Tag</span><span class="mono">{current.tag || "none"}</span></div>
      <p role="status" aria-live="polite">{status}</p>
      <div class="actions">
        {check.kind === "newer" ? (
          <button class="btn primary" disabled={busy} onClick={() => { setBusy(true); void update(); }}>{busy ? "Updating…" : "Update"}</button>
        ) : (
          <button class="btn" disabled={check.kind === "checking"} onClick={() => void run()}>Check for update</button>
        )}
        <button class="btn" onClick={() => reload()}>Reload</button>
      </div>
    </Sheet>
  );
}
