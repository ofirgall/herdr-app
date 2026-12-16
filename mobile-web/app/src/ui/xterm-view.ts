/** xterm.js behind the controller's `TermView`. */
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { TermView } from "./terminal-controller";

export const TERMINAL_THEME = {
  background: "#0A0D12",
  foreground: "#E6EDF3",
  cursor: "#58A6FF",
  cursorAccent: "#0A0D12",
  selectionBackground: "#264F78",
  black: "#0E1116", red: "#F85149", green: "#3FB950", yellow: "#D29922",
  blue: "#58A6FF", magenta: "#BC8CFF", cyan: "#39C5CF", white: "#C9D1D9",
  brightBlack: "#6E7681", brightRed: "#FF7B72", brightGreen: "#56D364", brightYellow: "#E3B341",
  brightBlue: "#79C0FF", brightMagenta: "#D2A8FF", brightCyan: "#56D4DD", brightWhite: "#F0F6FC",
};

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
    theme: TERMINAL_THEME,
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
