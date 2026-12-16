/** What the browser the app runs in can do, for onboarding and notifications. */

export interface Platform {
  /** Opened from the home screen icon (`navigator.standalone` or display-mode standalone). */
  standalone: boolean;
  /** iPhone or iPad (iPadOS reports a Mac with touch). */
  ios: boolean;
  /** HTTPS or localhost: service workers and push need it. */
  secure: boolean;
  /** Service worker, PushManager and Notification all exist. */
  pushSupported: boolean;
  /** The notification permission now, or "unsupported". */
  permission(): NotificationPermission | "unsupported";
}

/** An iOS browser tab: storage is separate from the installed app, and there is no push. */
export const iosTab = (p: Platform) => p.ios && !p.standalone;

export function detectPlatform(w: Window & typeof globalThis = window): Platform {
  const nav = w.navigator as Navigator & { standalone?: boolean };
  const standalone = nav.standalone === true || !!w.matchMedia?.("(display-mode: standalone)").matches;
  const ua = nav.userAgent ?? "";
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && (nav.maxTouchPoints ?? 0) > 1);
  const pushSupported = "serviceWorker" in nav && "PushManager" in w && "Notification" in w;
  return {
    standalone,
    ios,
    secure: w.isSecureContext === true,
    pushSupported,
    permission: () => ("Notification" in w ? w.Notification.permission : "unsupported"),
  };
}

/** Where there is no window (Node tests): installed, secure, no push. */
export const NO_PUSH_PLATFORM: Platform = { standalone: true, ios: false, secure: true, pushSupported: false, permission: () => "unsupported" };
