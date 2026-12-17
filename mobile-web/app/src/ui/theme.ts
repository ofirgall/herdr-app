/** The ofirkai theme as view code: the terminal palette and the agent brand colors (ux-spec 8.1). */

export const XTERM_THEME = {
  background: "#000000",
  foreground: "#ffffff",
  cursor: "#ffffff",
  cursorAccent: "#000000",
  selectionBackground: "#1c4a6c",
  black: "#2e3436", red: "#cc0000", green: "#4e9a06", yellow: "#c4a000",
  blue: "#3465a4", magenta: "#75507b", cyan: "#06989a", white: "#d3d7cf",
  brightBlack: "#555753", brightRed: "#ef2929", brightGreen: "#8ae234", brightYellow: "#fce94f",
  brightBlue: "#729fcf", brightMagenta: "#ad7fa8", brightCyan: "#34e2e2", brightWhite: "#eeeeec",
};

/** Agent brand colors (Search results, from the resume mod). */
export const AGENT_COLORS: Record<string, string> = {
  claude: "#e87b35",
  codex: "#00a67e",
  antigravity: "#4285f4",
  hermes: "#ffbf00",
  kimi: "#38bdf8",
};
