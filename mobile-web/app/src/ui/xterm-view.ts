/** xterm.js behind the controller's `TermView`. */
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { TermView } from "./terminal-controller";
import { XTERM_THEME } from "./theme";

export interface XtermView extends TermView {
  term: Terminal;
  onData(cb: (d: string) => void): void;
  onBinary(cb: (d: string) => void): void;
  focus(): void;
  dispose(): void;
}

export function createXtermView(parent: HTMLElement): XtermView {
  const term = new Terminal({
    fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: 13,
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
    get appCursor() { return term.modes.applicationCursorKeysMode; },
    paste(text) { term.paste(text); },
    onData(cb) { term.onData(cb); },
    onBinary(cb) { term.onBinary(cb); },
    focus() { term.focus(); },
    dispose() { term.dispose(); },
  };
}
