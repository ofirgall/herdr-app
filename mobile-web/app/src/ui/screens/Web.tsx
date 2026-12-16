/**
 * A web pane full screen (design D6): a slim bar (Back, Reload, Open in Safari) over the page.
 * Pages on localhost load from the host's web origin with a one-use ticket, never from the app's
 * origin; public https pages load directly; files and LAN pages say to open them on the computer.
 */
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { findWeb, originOf, type WebPane } from "../../core";
import { classifyWebUrl, ticketError, webBlocked, webMachine } from "../../host/web";
import { Icon, Sheet } from "../components";
import { useSubscription } from "../hooks";
import { hrefOf, type Route } from "../route";
import { useServices } from "../services";
import { useWebStatus } from "../web";

/** How long after connecting a pane that isn't in the layout counts as gone (remote layouts load later). */
export const SETTLE_MS = 2000;

type Frame =
  | { kind: "loading" }
  | { kind: "ready"; src: string; n: number }
  | { kind: "error"; message: string };

export interface WebScreenProps {
  machineId: string;
  blockId: string;
  back: Route;
  /** `window.open` (tests replace it). */
  openWindow?: (url: string, target: string) => Window | null;
}

export function WebScreen({ machineId, blockId, back, openWindow = (u, t) => window.open(u, t) }: WebScreenProps) {
  const services = useServices();
  const { machines, host, clipboard, platform } = services;
  useSubscription(machines);
  const web = useWebStatus(services);
  const resolved = machines.resolve(machineId, blockId);
  const session = resolved?.session;
  const id = resolved?.address ?? blockId;
  const found = session ? findWeb(session.state.layout, id) : undefined;
  // Keep showing a page whose pane closes while it's open.
  const kept = useRef<WebPane | undefined>(undefined);
  if (found) kept.current = found;
  const pane = found ?? kept.current;
  const connected = session?.state.status.kind === "connected";
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!connected) return;
    const t = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(t);
  }, [connected]);

  const target = pane ? classifyWebUrl(pane.url) : null;
  const computer = host.pairing.get()?.computer ?? session?.config.name ?? "your computer";
  const machine = session && pane ? webMachine(session.config, pane.machine) : "";
  const blocked = session && target?.kind === "proxy" ? webBlocked(session.config, host.pairing, web) : null;

  const [frame, setFrame] = useState<Frame>({ kind: "loading" });
  const [note, setNote] = useState("");
  const [ready, setReady] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const seq = useRef(0);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  /** A fresh ticket URL for this pane. The device token goes in the request header only. */
  const ticket = async (): Promise<string> => {
    const token = host.pairing.get()?.token;
    if (!token || !pane) throw new Error("this phone isn't paired");
    const r = await host.api.webOpen(token, { machine, url: pane.url });
    if (!r || typeof r.url !== "string" || !r.url) throw new Error("no page address in the answer");
    return r.url;
  };

  const load = async () => {
    if (!pane || !target) return;
    const n = ++seq.current;
    if (target.kind === "public") { setFrame({ kind: "ready", src: pane.url, n }); return; }
    if (target.kind !== "proxy" || blocked) return;
    setFrame({ kind: "loading" });
    try {
      const src = await ticket();
      if (live.current && n === seq.current) setFrame({ kind: "ready", src, n });
    } catch (e) {
      if (live.current && n === seq.current) setFrame({ kind: "error", message: ticketError(e, { computer, machine }) });
    }
  };

  const loadKey = pane && target ? `${pane.url}\0${target.kind}\0${blocked ?? ""}` : "";
  useEffect(() => { if (loadKey) void load(); }, [loadKey]);

  const openInSafari = async () => {
    if (!pane || !target) return;
    setNote("");
    if (target.kind === "public") { openWindow(pane.url, "_blank"); return; }
    // iOS home screen apps only hand a link to Safari from a tap on it: get the ticket, then offer the link.
    const direct = !(platform.ios && platform.standalone);
    const w = direct ? openWindow("", "_blank") : null;
    try {
      const url = await ticket();
      if (w) {
        try { w.opener = null; } catch { /* already cross-origin */ }
        w.location.href = url;
      } else if (live.current) setReady(url);
    } catch (e) {
      w?.close();
      if (live.current) setNote(ticketError(e, { computer, machine }));
    }
  };

  const title = target?.label ?? "Web page";
  const sub = pane ? `${pane.machine ?? session?.config.name ?? ""}${pane.machine || session ? " · " : ""}${pane.url}` : "";
  const canAct = !!pane && (target?.kind === "public" || (target?.kind === "proxy" && !blocked));

  let body;
  if (!session) {
    body = <Message big="This machine is gone">It was removed from this phone.</Message>;
  } else if (!pane) {
    body = connected && settled
      ? <Message big="This web pane is closed">It's no longer in a space on {originOf(id) ?? session.config.name}.</Message>
      : <Message big="Looking for this page…" />;
  } else if (target!.kind === "file" || target!.kind === "elsewhere") {
    body = (
      <Message big="Open on your computer">
        <div>{target!.kind === "file" ? "This page is a file on " : "This page is on an address only "}{pane.machine ?? computer}{target!.kind === "file" ? "." : " can reach."}</div>
        <div class="web-url">{pane.url}</div>
        <button class="btn small" onClick={() => void clipboard.writeText(pane.url).then(() => setCopied(true), () => undefined)}>
          {Icon.copy()}{copied ? "Copied" : "Copy address"}
        </button>
      </Message>
    );
  } else if (blocked) {
    body = <Message big="Can't open this page here">{blocked}</Message>;
  } else if (frame.kind === "error") {
    body = (
      <Message big="Couldn't open this page">
        <div role="alert">{frame.message}</div>
        <button class="btn small" onClick={() => void load()}>Try again</button>
      </Message>
    );
  } else if (frame.kind === "loading") {
    body = <Message big="Opening…" />;
  } else {
    body = (
      <iframe
        key={frame.n}
        class="web-frame"
        src={frame.src}
        title={title}
        allow="clipboard-read; clipboard-write; fullscreen"
        allowFullScreen
        referrerpolicy="no-referrer"
      />
    );
  }

  return (
    <div class="web-screen">
      <header class="term-head web-head">
        <a class="back" href={hrefOf(back)} aria-label="Back">{Icon.back()}</a>
        <div class="titles">
          <div class="t1">{title}</div>
          <div class="t2"><span>{sub}</span></div>
        </div>
        <button class="icon-btn" aria-label="Reload" disabled={!canAct} onClick={() => void load()}>{Icon.refresh()}</button>
        <button class="icon-btn" aria-label="Open in Safari" disabled={!canAct} onClick={() => void openInSafari()}>{Icon.external()}</button>
      </header>
      <div class="web-body">
        {body}
        {note ? <div class="term-note web-toast" role="status" onClick={() => setNote("")}>{note}</div> : null}
      </div>
      {ready ? (
        <Sheet label="Open in Safari" onClose={() => setReady(null)}>
          <h2>Open in Safari</h2>
          <p>The page is ready. The link works once, for a minute.</p>
          <div class="actions">
            <button class="btn" onClick={() => setReady(null)}>Cancel</button>
            <a class="btn primary" href={ready} target="_blank" rel="noopener noreferrer" onClick={() => setReady(null)}>Open</a>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}

function Message({ big, children }: { big: string; children?: ComponentChildren }) {
  return (
    <div class="empty web-msg">
      <div class="big">{big}</div>
      {children}
    </div>
  );
}

