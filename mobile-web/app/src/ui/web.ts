/** The host's web status (`GET /api/web`) for the screens that show web panes. */
import { useEffect, useState } from "preact/hooks";
import type { WebStatus } from "../host/api";
import { loadWebStatus } from "../host/web";
import { useSubscription } from "./hooks";
import type { Services } from "./services";

/** The last answer per services instance, so a screen shows it at once while asking again. */
const last = new WeakMap<Services, WebStatus | null>();

/**
 * The host's web status, asked for on mount while paired. null until it answers, and when it
 * can't be reached (rows stay tappable then; the web screen says what went wrong).
 */
export function useWebStatus(services: Services): WebStatus | null {
  const { host } = services;
  useSubscription(host.pairing);
  const token = host.pairing.get()?.token ?? "";
  const [status, setStatus] = useState<WebStatus | null>(() => (token ? last.get(services) ?? null : null));
  useEffect(() => {
    if (!token) { setStatus(null); return; }
    let live = true;
    void loadWebStatus(host.api, token).then((s) => {
      last.set(services, s);
      if (live) setStatus(s);
    });
    return () => { live = false; };
  }, [token]);
  return token ? status : null;
}
