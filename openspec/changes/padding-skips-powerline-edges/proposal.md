# Proposal

## Why

On the alternate screen, the padding around the terminal grid takes the colors of bands at the grid's edges. A Neovim lualine "bubbles" statusline on the bottom row (cmdheight=0) is made of colored sections joined by one-cell Powerline caps (``, ``, ``, ``) whose cell background is the editor background. The sections are extended down into the padding and the caps are not, so the bar looks misaligned: a filled strip under the pills, square-cut where the rounded caps end. It is most visible in a split pane, where the padding left below the last row can be tall.

## What Changes

- An edge row (the grid's top or bottom row) that contains a Powerline separator glyph (U+E0B0–U+E0D7) no longer extends its colored sections into the padding on that edge. That edge's padding takes the base fill (the full-screen color, or the terminal's default background).
- Only the affected edge falls back. The other edges, corners not fed by that row, plain colored bars without separator glyphs, and the short-accent continuation rule behave as before.
- `defaults/AGENTS.md` describes the exception under `terminal_padding`.

## Capabilities

### New Capabilities
- `terminal-padding`: how the padding around a terminal grid is filled on the alternate screen (base color, colored bands reaching the padding, and when an edge keeps the base fill).

### Modified Capabilities

## Impact

- `src/terminal.rs` (`padding_runs`) and its tests (`src/terminal.rs` test module, `src/terminal/padding_tests.rs`).
- `defaults/AGENTS.md` (`terminal_padding` entry).
- No settings, API or data changes. Users with Powerline/bubble bars on a top or bottom edge row see the default padding fill on that edge instead of an extended section color.
