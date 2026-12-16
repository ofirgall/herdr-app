import { beforeEach, describe, expect, it, vi } from "vitest";
import { Core } from "../../src/core/core";
import { AUTOMATIC_INPUT, CLOSE, CREDIT, DATA, RESIZE } from "../../src/core/frames";
import { TerminalController, USER_WINDOW_MS, type SessionLike, type TermView } from "../../src/ui/terminal-controller";
import { FakePeer, flush, pair } from "../core/helpers";
import { FakeVisibility } from "./setup";

const dec = new TextDecoder();

/** xterm.js stand-in: draws when told to. */
class FakeView implements TermView {
  pending: (() => void)[] = [];
  written: string[] = [];
  resets = 0;
  size = { cols: 80, rows: 24 };
  appCursor = false;
  pasted: string[] = [];
  write(bytes: Uint8Array, drawn: () => void) { this.written.push(dec.decode(bytes)); this.pending.push(drawn); }
  drawAll() { for (const d of this.pending.splice(0)) d(); }
  reset() { this.resets++; }
  fit() { return { ...this.size }; }
  paste(t: string) { this.pasted.push(t); }
}

class FakeSession implements SessionLike {
  connectedCore: Core | undefined;
  private cbs = new Set<() => void>();
  private re = new Set<() => void>();
  seen = { open: vi.fn(), close: vi.fn(), setVisible: vi.fn() };
  subscribe(cb: () => void) { this.cbs.add(cb); return () => this.cbs.delete(cb); }
  onReattach(cb: () => void) { this.re.add(cb); return () => this.re.delete(cb); }
  changed() { for (const cb of [...this.cbs]) cb(); }
  reattached() { for (const cb of [...this.re]) cb(); }
}

const credits = (peer: FakePeer, ch: number) =>
  peer.sent(ch, CREDIT).reduce((n, f) => n + new DataView(f.payload.buffer, f.payload.byteOffset, 4).getUint32(0, true), 0);
const typed = (peer: FakePeer, ch: number, kind = DATA) => peer.sent(ch, kind).map((f) => dec.decode(f.payload));

async function setup(o: { attach?: (p: any) => unknown } = {}) {
  const { transport, peer } = pair();
  let channel = 7;
  peer.on("terminal.attach", o.attach ?? (() => ({ channel: channel++, terminal: { address: "t1" }, automatic_input: true })));
  const core = await Core.connect(transport);
  const session = new FakeSession();
  session.connectedCore = core;
  const view = new FakeView();
  const visibility = new FakeVisibility();
  let clock = 1000;
  const ctl = new TerminalController({ session, address: "t1", view, visibility, now: () => clock });
  ctl.start();
  await flush();
  await flush();
  return { peer, core, session, view, visibility, ctl, advance: (ms: number) => { clock += ms; } };
}

describe("terminal controller", () => {
  it("attaches with the fitted size and 2000 lines of history, and opens the seen writer", async () => {
    const { peer, ctl, session } = await setup();
    const attach = peer.calls.find((c) => c.method === "terminal.attach")!;
    expect(attach.params).toMatchObject({ terminal: "t1", cols: 80, rows: 24, history: 2000 });
    expect(ctl.state.attached).toBe(true);
    expect(session.seen.open).toHaveBeenCalledWith("t1");
    expect(session.seen.setVisible).toHaveBeenCalledWith(true);
  });

  it("grants credit equal to the bytes drawn, only once drawn", async () => {
    const { peer, view } = await setup();
    peer.data(7, "hello ");
    peer.data(7, "wörld\r\n");
    peer.data(7, "x".repeat(5000));
    await flush();
    expect(credits(peer, 7)).toBe(0);
    view.drawAll();
    const total = new TextEncoder().encode("hello wörld\r\n").length + 5000;
    expect(credits(peer, 7)).toBe(total);
  });

  it("detaches (CLOSE) on leaving the screen and closes the seen writer", async () => {
    const { peer, ctl, session } = await setup();
    ctl.dispose();
    expect(peer.sent(7, CLOSE)).toHaveLength(1);
    expect(session.seen.close).toHaveBeenCalledWith("t1");
  });

  it("detaches when the page is hidden and attaches again when visible", async () => {
    const { peer, visibility, ctl, view } = await setup();
    visibility.set(false);
    expect(peer.sent(7, CLOSE)).toHaveLength(1);
    expect(ctl.state.attached).toBe(false);
    visibility.set(true);
    await flush(); await flush();
    expect(peer.calls.filter((c) => c.method === "terminal.attach")).toHaveLength(2);
    expect(ctl.attachedChannel).toBe(8);
    expect(view.resets).toBe(2); // history replays onto a clean screen
  });

  it("does not resize while hidden; resizes on a fit change while in front", async () => {
    const { peer, visibility, ctl, view } = await setup();
    view.size = { cols: 120, rows: 30 };
    visibility.state = false; // hidden, before the detach handler runs
    ctl.viewportChanged();
    expect(peer.sent(7, RESIZE)).toHaveLength(0);
    visibility.state = true;
    ctl.viewportChanged();
    const r = peer.sent(7, RESIZE);
    expect(r).toHaveLength(1);
    const v = new DataView(r[0].payload.buffer, r[0].payload.byteOffset, 4);
    expect([v.getUint16(0, true), v.getUint16(2, true)]).toEqual([120, 30]);
    ctl.viewportChanged(); // same size: nothing new
    expect(peer.sent(7, RESIZE)).toHaveLength(1);
  });

  it("sends typing as input, with the sticky ctrl: Ctrl then d is 0x04", async () => {
    const { peer, ctl } = await setup();
    ctl.type("yes\r");
    ctl.ctrl.toggle();
    expect(ctl.state.ctrl).toBe(true);
    ctl.type("d");
    expect(ctl.state.ctrl).toBe(false);
    ctl.type("d");
    expect(typed(peer, 7)).toEqual(["yes\r", "\x04", "d"]);
  });

  it("quick replies send text and Return", async () => {
    const { peer, ctl } = await setup();
    ctl.quickReply("y");
    ctl.quickReply("n");
    ctl.quickReply("continue");
    expect(typed(peer, 7)).toEqual(["y\r", "n\r", "continue\r"]);
  });

  it("bar keys and paste", async () => {
    const { peer, ctl, view } = await setup();
    ctl.barKey("esc");
    ctl.barKey("up");
    ctl.barKey("ctrl-c");
    view.appCursor = true;
    ctl.barKey("up");
    ctl.paste("ls -la");
    expect(typed(peer, 7)).toEqual(["\x1b", "\x1b[A", "\x03", "\x1bOA"]);
    expect(view.pasted).toEqual(["ls -la"]);
  });

  it("engine replies while drawing go as automatic input; typing stays typing", async () => {
    const { peer, ctl, view, advance } = await setup();
    peer.data(7, "\x1b[c");
    await flush();
    advance(USER_WINDOW_MS + 1);
    ctl.fromTerminal("\x1b[?1;2c"); // xterm answered the DA query while parsing
    ctl.userActivity();
    ctl.fromTerminal("k"); // a key during the same write
    view.drawAll();
    ctl.fromTerminal("j"); // nothing being drawn: typing
    ctl.fromTerminalBinary("\x1b[M !!");
    expect(typed(peer, 7, AUTOMATIC_INPUT)).toEqual(["\x1b[?1;2c", "\x1b[M !!"]);
    expect(typed(peer, 7, DATA)).toEqual(["k", "j"]);
  });

  it("shows why the stream closed and stops sending", async () => {
    const { peer, ctl } = await setup();
    peer.close(7, { exit_code: 1 });
    await flush();
    expect(ctl.state.closed).toBe("exited with code 1");
    expect(ctl.state.attached).toBe(false);
    ctl.type("x");
    ctl.quickReply("y");
    ctl.barKey("esc");
    expect(typed(peer, 7)).toEqual([]);
  });

  it("reattaches after the session reconnects", async () => {
    const { peer, ctl, session, core } = await setup();
    // The connection drops: the stream reports lost.
    const { transport: t2, peer: peer2 } = pair();
    peer2.on("terminal.attach", () => ({ channel: 3, terminal: { address: "t1" } }));
    core.close();
    expect(ctl.state.attached).toBe(false);
    session.connectedCore = await Core.connect(t2);
    session.reattached();
    await flush(); await flush();
    expect(peer2.calls.map((c) => c.method)).toContain("terminal.attach");
    expect(ctl.attachedChannel).toBe(3);
    expect(peer.calls.filter((c) => c.method === "terminal.attach")).toHaveLength(1);
  });

  it("does not attach while hidden, and attaches once the session connects", async () => {
    const { transport, peer } = pair();
    peer.on("terminal.attach", () => ({ channel: 9, terminal: {} }));
    const core = await Core.connect(transport);
    const session = new FakeSession();
    const visibility = new FakeVisibility();
    visibility.state = false;
    const ctl = new TerminalController({ session, address: "t1", view: new FakeView(), visibility });
    ctl.start();
    session.connectedCore = core;
    session.changed();
    await flush();
    expect(peer.calls.filter((c) => c.method === "terminal.attach")).toHaveLength(0);
    visibility.set(true);
    await flush(); await flush();
    expect(ctl.attachedChannel).toBe(9);
  });
});
