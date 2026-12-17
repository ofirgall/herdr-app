/** xterm.js behind the controller's `TermView`. */
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { TermView } from "./terminal-controller";
import { XTERM_THEME } from "./theme";

/** Terminal text size (px): the default, its limits, and where this phone remembers the choice. */
export const FONT_DEFAULT = 13;
export const FONT_MIN = 8;
export const FONT_MAX = 26;
export const FONT_KEY = "herdr.terminal.fontSize";

export const clampFont = (n: number): number => Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(n)));

/** The remembered size, else the default. */
export function storedFontSize(storage: Pick<Storage, "getItem"> | undefined = typeof localStorage === "undefined" ? undefined : localStorage): number {
  try {
    const n = Number(storage?.getItem(FONT_KEY));
    return Number.isFinite(n) && n > 0 ? clampFont(n) : FONT_DEFAULT;
  } catch { return FONT_DEFAULT; }
}

export interface XtermView extends TermView {
  fontSize: number;
  /** Changes the text size and remembers it on this phone; the caller refits. */
  setFontSize(px: number): number;
  term: Terminal;
  onData(cb: (d: string) => void): void;
  onBinary(cb: (d: string) => void): void;
  focus(): void;
  dispose(): void;
}

export function createXtermView(parent: HTMLElement): XtermView {
  const term = new Terminal({
    fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: storedFontSize(),
    lineHeight: 1.15,
    scrollback: 5000,
    theme: XTERM_THEME,
    cursorBlink: false,
    allowProposedApi: false,
    convertEol: false,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(parent);
  return {
    term,
    write(bytes, drawn) { term.write(bytes, drawn); },
    reset() { term.reset(); },
    fit() {
      try { fit.fit(); } catch { /* not laid out yet */ }
      return { cols: term.cols, rows: term.rows };
    },
    get fontSize() { return term.options.fontSize ?? FONT_DEFAULT; },
    setFontSize(px) {
      const n = clampFont(px);
      term.options.fontSize = n;
      try { localStorage.setItem(FONT_KEY, String(n)); } catch { /* storage off: the size lasts this visit */ }
      return n;
    },
    get appCursor() { return term.modes.applicationCursorKeysMode; },
    paste(text) { term.paste(text); },
    onData(cb) { term.onData(cb); },
    onBinary(cb) { term.onBinary(cb); },
    focus() { term.focus(); },
    dispose() { term.dispose(); },
  };
}
