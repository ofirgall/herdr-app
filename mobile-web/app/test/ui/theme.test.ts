// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AGENT_COLORS, XTERM_THEME } from "../../src/ui/theme";

const css = readFileSync(resolve(__dirname, "../../src/ui/styles.css"), "utf8");

describe("theme tokens", () => {
  it("styles.css carries the ofirkai values", () => {
    expect(css).toMatch(/--done: #3fb97f;/);
    expect(css).toMatch(/--bg: #080c10;/);
    expect(css).toMatch(/--working: #f8921a;/);
    expect(css).toMatch(/--blocked: #ea417e;/);
  });

  it("keeps the old names as aliases", () => {
    expect(css).toMatch(/--orange: var\(--working\);/);
    expect(css).toMatch(/--green: var\(--done\);/);
    expect(css).toMatch(/--red: var\(--blocked\);/);
    expect(css).toMatch(/--orange-border: color-mix\(in srgb, var\(--working\) 20%/);
  });

  it("imports the screen partials", () => {
    for (const n of ["tree", "inbox", "sheets", "space", "prs", "search", "arrange", "create"]) expect(css).toContain(`@import "./styles/${n}.css";`);
  });

  it("the terminal palette", () => {
    expect(XTERM_THEME.brightGreen).toBe("#8ae234"); // ANSI 10
    expect(XTERM_THEME.background).toBe("#000000");
    expect(XTERM_THEME.foreground).toBe("#ffffff");
    expect(XTERM_THEME.cursor).toBe("#ffffff");
    expect(XTERM_THEME.selectionBackground).toBe("#1c4a6c");
    expect(AGENT_COLORS.claude).toBe("#e87b35");
  });

  it("xterm-view gives the theme to Terminal", async () => {
    const opts: any[] = [];
    vi.doMock("@xterm/xterm", () => ({ Terminal: class { modes = {}; constructor(o: unknown) { opts.push(o); } loadAddon() {} open() {} } }));
    vi.doMock("@xterm/addon-fit", () => ({ FitAddon: class {} }));
    vi.doMock("@xterm/xterm/css/xterm.css", () => ({}));
    const { createXtermView } = await import("../../src/ui/xterm-view");
    createXtermView(document.createElement("div"));
    expect(opts[0].theme).toBe(XTERM_THEME);
  });
});
