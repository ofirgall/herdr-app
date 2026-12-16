/** The build this app came from (vite.config.ts defines it; tests see the fallback). */
export interface BuildInfo { version: string; commit: string; dirty: boolean; tag: string; time: string }

declare const __BUILD__: BuildInfo | undefined;

export const BUILD: BuildInfo = typeof __BUILD__ !== "undefined"
  ? __BUILD__
  : { version: "0.0.0", commit: "", dirty: false, tag: "", time: "" };

export const sameBuild = (a: BuildInfo, b: BuildInfo): boolean => a.commit === b.commit && a.time === b.time && a.dirty === b.dirty;

/** The build the server has now (`/version.json`, never cached), or null when it can't say. */
export async function serverBuild(fetchFn: typeof fetch = fetch): Promise<BuildInfo | null> {
  try {
    const r = await fetchFn(new URL("version.json", document.baseURI).href, { cache: "no-store" });
    if (!r.ok) return null;
    const b = (await r.json()) as Partial<BuildInfo>;
    return typeof b.time === "string" && typeof b.commit === "string" ? (b as BuildInfo) : null;
  } catch { return null; }
}

/** Fetches the new service worker (if any), lets it take over, and reloads into the new build. */
export async function applyUpdate(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
  } catch { /* reload anyway: the server has the new files */ }
  location.reload();
}
