import { describe, expect, it, vi } from "vitest";
import { OPEN_MESSAGE, onNotificationClick, onPush, parsePayload, type ClientLike, type SwScope } from "../../src/sw/handlers";

const SCOPE = "https://studio.tail0.ts.net/";

function scope(clients: ClientLike[] = [], o: { badge?: boolean } = {}) {
  const showNotification = vi.fn(async () => {});
  const openWindow = vi.fn(async () => null);
  const matchAll = vi.fn(async () => clients);
  const setAppBadge = vi.fn(async () => {});
  const clearAppBadge = vi.fn(async () => {});
  const s: SwScope = {
    registration: { scope: SCOPE, showNotification },
    clients: { matchAll, openWindow },
    navigator: o.badge === false ? {} : { setAppBadge, clearAppBadge },
  };
  return { s, showNotification, openWindow, matchAll, setAppBadge, clearAppBadge };
}

const data = (v: unknown) => ({ text: () => (typeof v === "string" ? v : JSON.stringify(v)) });

function client(url: string, o: Partial<ClientLike> = {}): ClientLike & { focus: ReturnType<typeof vi.fn>; postMessage: ReturnType<typeof vi.fn>; navigate: ReturnType<typeof vi.fn> } {
  return { url, focus: vi.fn(async () => undefined), postMessage: vi.fn(), navigate: vi.fn(async () => undefined), ...o } as any;
}

describe("push", () => {
  it("shows the notification with tag, renotify and the URL, and sets the badge", async () => {
    const { s, showNotification, setAppBadge } = scope();
    await onPush(s, data({ t: "claude · api needs you", b: "Allow rm?", u: "/#/t/studio/mb-air%2Ft3", tag: "mb-air/t3", n: 2 }));
    expect(showNotification).toHaveBeenCalledWith("claude · api needs you", {
      body: "Allow rm?", tag: "mb-air/t3", renotify: true, data: { url: "/#/t/studio/mb-air%2Ft3" },
      icon: `${SCOPE}icon-192.png`, badge: `${SCOPE}icon-192.png`,
    });
    expect(setAppBadge).toHaveBeenCalledWith(2);
  });

  it("clears the badge at 0, and works where badges don't exist", async () => {
    const a = scope();
    await onPush(a.s, data({ t: "x", b: "", u: "/#/", tag: "m/t1", n: 0 }));
    expect(a.clearAppBadge).toHaveBeenCalled();
    const b = scope([], { badge: false });
    await onPush(b.s, data({ t: "x", b: "", u: "/#/", tag: "m/t1", n: 3 }));
    expect(b.showNotification).toHaveBeenCalledTimes(1);
  });

  it("an empty, non-JSON or odd payload still shows one notification (iOS requires it)", async () => {
    for (const d of [null, undefined, data(""), data("hello"), data("{broken"), data({ nope: 1 }), { text: () => { throw new Error("x"); } }]) {
      const { s, showNotification } = scope();
      await onPush(s, d as any);
      expect(showNotification).toHaveBeenCalledTimes(1);
      const [title, opts] = (showNotification.mock.calls[0] as unknown) as [string, any];
      expect(title).toBe("Herdr");
      expect(opts.data).toEqual({ url: "/#/" });
      expect(opts.renotify).toBeUndefined();
    }
  });

  it("parses the payload defensively", () => {
    expect(parsePayload(data({ t: "T", b: 5, u: "", n: -1 }))).toEqual({ t: "T", b: "", u: "/#/" });
    expect(parsePayload(data("plain words"))).toEqual({ t: "Herdr", b: "plain words", u: "/#/" });
  });
});

describe("notification click", () => {
  const note = (url: string) => ({ data: { url }, close: vi.fn() });

  it("closes it, focuses an open window and tells it the URL to open", async () => {
    const bg = client(`${SCOPE}#/`, { visibilityState: "hidden" });
    const fg = client(`${SCOPE}#/machines`, { visibilityState: "visible" });
    const { s, openWindow } = scope([bg, fg]);
    const n = note("/#/t/studio/t1");
    await onNotificationClick(s, n);
    expect(n.close).toHaveBeenCalled();
    expect(fg.focus).toHaveBeenCalled();
    expect(fg.postMessage).toHaveBeenCalledWith({ type: OPEN_MESSAGE, url: `${SCOPE}#/t/studio/t1` });
    expect(bg.focus).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("navigates the window when it can't take a message", async () => {
    const c = client(`${SCOPE}#/`, { postMessage: () => { throw new Error("detached"); } });
    const { s } = scope([c]);
    await onNotificationClick(s, note("/#/t/studio/t1"));
    expect(c.navigate).toHaveBeenCalledWith(`${SCOPE}#/t/studio/t1`);
  });

  it("opens the app on that agent when no window is open", async () => {
    const { s, openWindow } = scope([]);
    await onNotificationClick(s, note("/#/t/studio/mb-air%2Ft3"));
    expect(openWindow).toHaveBeenCalledWith(`${SCOPE}#/t/studio/mb-air%2Ft3`);
  });
});

describe("the host's command and worktree kinds", () => {
  const kinds: [string, string][] = [
    ["command finished", "/#/t/studio/t14"],
    ["worktree ready", "/#/space/studio/s-new-1"],
    ["worktree failed", "/#/inbox"],
  ];

  it("shows each with its tap URL and tag", async () => {
    for (const [t, u] of kinds) {
      const { s, showNotification } = scope();
      await onPush(s, data({ t, b: "x", u, tag: `k/${u}` }));
      expect(showNotification).toHaveBeenCalledWith(t, expect.objectContaining({ data: { url: u }, tag: `k/${u}`, renotify: true }));
    }
  });

  it("a tap focuses the open window and tells it the URL; with none open it opens one", async () => {
    for (const [, u] of kinds) {
      const c = client(`${SCOPE}#/`, { focused: true });
      const a = scope([c]);
      await onNotificationClick(a.s, { data: { url: u }, close: vi.fn() });
      expect(c.postMessage).toHaveBeenCalledWith({ type: OPEN_MESSAGE, url: new URL(u, SCOPE).href });
      const b = scope([]);
      await onNotificationClick(b.s, { data: { url: u }, close: vi.fn() });
      expect(b.openWindow).toHaveBeenCalledWith(new URL(u, SCOPE).href);
    }
  });
});
