/** Bytes for the extra key bar and the sticky Ctrl (terminal-view spec). */

export type BarKey = "esc" | "tab" | "up" | "down" | "left" | "right" | "ctrl-c";

const ARROW_LETTER: Record<string, string> = { up: "A", down: "B", right: "C", left: "D" };

/**
 * The bytes of a bar key. `appCursor`: the program asked for application
 * cursor keys (DECCKM), so arrows are `ESC O x`. With `ctrl`, arrows get the
 * xterm Ctrl modifier (`ESC [1;5x`).
 */
export function barKeyBytes(key: BarKey, opts: { ctrl?: boolean; appCursor?: boolean } = {}): string {
  switch (key) {
    case "esc": return "\x1b";
    case "tab": return "\t";
    case "ctrl-c": return "\x03";
    default: {
      const l = ARROW_LETTER[key];
      if (opts.ctrl) return `\x1b[1;5${l}`;
      return opts.appCursor ? `\x1bO${l}` : `\x1b[${l}`;
    }
  }
}

/** Ctrl applied to one typed character: letters and @[\]^_ map to 0x00..0x1f, space to NUL, ? to DEL. Others are unchanged. */
export function ctrlChar(ch: string): string {
  if (ch.length !== 1) return ch;
  const c = ch.charCodeAt(0);
  if (c >= 0x61 && c <= 0x7a) return String.fromCharCode(c - 0x60); // a-z
  if (c >= 0x40 && c <= 0x5f) return String.fromCharCode(c - 0x40); // @ A-Z [ \ ] ^ _
  if (ch === " ") return "\x00";
  if (ch === "?") return "\x7f";
  return ch;
}

/**
 * The sticky Ctrl of the key bar: tap it, and the next key typed gets Ctrl,
 * then it turns off. `onChange` tells the view to redraw the latch.
 */
export class CtrlLatch {
  private on = false;
  constructor(private onChange: (on: boolean) => void = () => {}) {}

  get latched(): boolean { return this.on; }

  toggle(): void { this.set(!this.on); }

  set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.onChange(on);
  }

  /** Typed text through the latch: when on, Ctrl goes to its first character and the latch turns off. */
  apply(text: string): string {
    if (!this.on || text === "") return text;
    this.set(false);
    const first = String.fromCodePoint(text.codePointAt(0)!);
    return ctrlChar(first) + text.slice(first.length);
  }

  /** A bar key through the latch (Ctrl only changes arrows; any bar key turns it off). */
  barKey(key: BarKey, appCursor = false): string {
    const ctrl = this.on;
    this.set(false);
    return barKeyBytes(key, { ctrl, appCursor });
  }
}

/** One tap answers: the text, then Return. */
export const QUICK_REPLIES = ["y", "n", "continue"] as const;
export const quickReplyBytes = (text: string) => `${text}\r`;
