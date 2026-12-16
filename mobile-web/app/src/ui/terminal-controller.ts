/**
 * The Terminal screen's logic, apart from xterm.js and Preact so it can be
 * tested: attach with the fitted size and 2000 lines of history, credit for
 * every byte drawn, detach on leaving and when the page is hidden, reattach
 * when it is visible again or the session reconnected, resize only while in
 * front, the closed-stream message, input routing and the sticky Ctrl.
 */
import type { Attached, Core, Stream, VisibilitySource } from "../core";
import { CtrlLatch, quickReplyBytes, type BarKey } from "./keys";
import { closedText } from "./format";

/** The drawing side (xterm.js in the app, a fake in tests). */
export interface TermView {
  /** Draw bytes; `drawn` runs once they are parsed. */
  write(bytes: Uint8Array, drawn: () => void): void;
  /** Clear screen and scrollback (before an attach replays history). */
  reset(): void;
  /** Fit to the screen; the resulting size. */
  fit(): { cols: number; rows: number };
  /** The program asked for application cursor keys. */
  readonly appCursor: boolean;
  /** Paste as the terminal does (bracketed when the program asked). Comes back through `fromTerminal`. */
  paste(text: string): void;
}

/** What the controller needs from a `MachineSession`. */
export interface SessionLike {
  readonly connectedCore: Pick<Core, "attach" | "input" | "automaticInput" | "credit" | "resize" | "detach"> | undefined;
  subscribe(cb: () => void): () => void;
  onReattach(cb: () => void): () => void;
  readonly seen: { open(address: string): void; close(address: string): void; setVisible(on: boolean): void };
}

export interface ControllerState {
  /** Attached and drawing. */
  attached: boolean;
  /** The program ended: why. Input is off. */
  closed?: string;
  /** Attaching failed: the core's message. */
  error?: string;
  /** Sticky Ctrl is latched. */
  ctrl: boolean;
}

type CoreLike = NonNullable<SessionLike["connectedCore"]>;

const enc = new TextEncoder();
const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

/** How long after a key/tap the terminal's output still counts as typing. */
export const USER_WINDOW_MS = 150;

export interface ControllerOptions {
  session: SessionLike;
  address: string;
  view: TermView;
  visibility: VisibilitySource;
  onChange?: (s: ControllerState) => void;
  now?: () => number;
}

export class TerminalController {
  private _state: ControllerState = { attached: false, ctrl: false };
  private channel?: number;
  private core?: CoreLike;
  private gen = 0;
  private attaching = false;
  private disposed = false;
  private started = false;
  private owed = 0;
  private pendingWrites = 0;
  private lastUser = -Infinity;
  private size?: { cols: number; rows: number };
  private offs: (() => void)[] = [];
  private now: () => number;
  readonly ctrl: CtrlLatch;

  constructor(private o: ControllerOptions) {
    this.now = o.now ?? (() => performance.now());
    this.ctrl = new CtrlLatch((on) => this.patch({ ctrl: on }));
  }

  get state(): ControllerState { return this._state; }
  /** The channel while attached (tests). */
  get attachedChannel(): number | undefined { return this.channel; }

  start(): void {
    if (this.started) return;
    this.started = true;
    const { session, address, visibility } = this.o;
    session.seen.setVisible(true);
    session.seen.open(address);
    this.offs.push(
      session.subscribe(() => void this.attach()),
      session.onReattach(() => {
        if (this.core && this.core !== session.connectedCore) this.dropChannel();
        void this.attach();
      }),
      visibility.subscribe((visible) => (visible ? void this.attach() : this.detach())),
    );
    void this.attach();
  }

  /** Leaving the screen: detach (the program keeps running). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detach();
    for (const off of this.offs) off();
    this.offs = [];
    this.o.session.seen.close(this.o.address);
  }

  /** The screen rotated or the keyboard opened/closed. Sends the new size only while in front. */
  viewportChanged(): void {
    if (this.disposed || !this.o.visibility.visible()) return;
    const size = this.o.view.fit();
    if (this.size && size.cols === this.size.cols && size.rows === this.size.rows) return;
    this.size = size;
    if (this.channel !== undefined && this.core) this.core.resize(this.channel, size.cols, size.rows);
  }

  /** A key, tap or paste on the terminal: output in the next moment is typing. */
  userActivity(): void { this.lastUser = this.now(); }

  /**
   * xterm.js `onData`: typing, or the engine answering a query while it parses
   * our writes. Typing goes through the Ctrl latch; answers are automatic input.
   */
  fromTerminal(data: string): void {
    if (this.pendingWrites > 0 && this.now() - this.lastUser > USER_WINDOW_MS) this.automatic(enc.encode(data));
    else this.type(data);
  }

  /** xterm.js `onBinary`: the engine's own reports. */
  fromTerminalBinary(data: string): void { this.automatic(latin1(data)); }

  /** Typed text (phone keyboard). */
  type(text: string): void { this.send(this.ctrl.apply(text)); }

  barKey(key: BarKey): void { this.send(this.ctrl.barKey(key, this.o.view.appCursor)); }

  quickReply(text: string): void { this.ctrl.set(false); this.send(quickReplyBytes(text)); }

  paste(text: string): void {
    if (!text || this._state.closed) return;
    this.ctrl.set(false);
    this.userActivity();
    this.o.view.paste(text);
  }

  private send(text: string): void {
    if (!text || this.channel === undefined || !this.core || this._state.closed) return;
    this.core.input(this.channel, enc.encode(text));
  }

  private automatic(bytes: Uint8Array): void {
    if (!bytes.length || this.channel === undefined || !this.core || this._state.closed) return;
    this.core.automaticInput(this.channel, bytes);
  }

  private patch(p: Partial<ControllerState>): void {
    this._state = { ...this._state, ...p };
    this.o.onChange?.(this._state);
  }

  private async attach(): Promise<void> {
    if (this.disposed || this.attaching || this.channel !== undefined || this._state.closed) return;
    if (!this.o.visibility.visible()) return;
    const core = this.o.session.connectedCore;
    if (!core) return;
    this.attaching = true;
    const gen = ++this.gen;
    const size = this.o.view.fit();
    this.size = size;
    this.o.view.reset();
    this.owed = 0;
    let attached: Attached | undefined;
    try {
      attached = await core.attach(this.o.address, size, (item) => this.onItem(gen, core, item));
    } catch (e) {
      this.attaching = false;
      if (gen === this.gen && !this.disposed) this.patch({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
    this.attaching = false;
    if (gen !== this.gen || this.disposed || !this.o.visibility.visible()) {
      if (!this._state.closed) core.detach(attached.channel);
      if (!this.disposed) void this.attach();
      return;
    }
    if (this._state.closed) return; // closed before the reply was handled
    this.channel = attached.channel;
    this.core = core;
    if (this.owed) { core.credit(attached.channel, this.owed); this.owed = 0; }
    this.patch({ attached: true, error: undefined });
  }

  private onItem(gen: number, core: CoreLike, item: Stream): void {
    if (gen !== this.gen) return;
    if (item.kind === "data") {
      const n = item.bytes.length;
      this.pendingWrites++;
      this.o.view.write(item.bytes, () => {
        this.pendingWrites--;
        if (gen !== this.gen) return;
        if (this.channel !== undefined) core.credit(this.channel, n);
        else this.owed += n;
      });
    } else if (item.kind === "closed") {
      this.channel = undefined;
      this.core = undefined;
      this.ctrl.set(false);
      this.patch({ attached: false, closed: closedText(item.payload) });
    } else {
      // The connection dropped; the session reconnects and we attach again.
      this.dropChannel();
    }
  }

  private dropChannel(): void {
    this.gen++;
    this.channel = undefined;
    this.core = undefined;
    if (this._state.attached) this.patch({ attached: false });
  }

  private detach(): void {
    const { channel, core } = this;
    this.dropChannel();
    if (channel !== undefined && core) core.detach(channel);
  }
}
