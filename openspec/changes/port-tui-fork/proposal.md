# Proposal

## Why

The personal herdr TUI fork (`ofirgall/herdr` `fork-v0.9.x`, 72 commits over
`herdrdev/herdr`) carries the sidebar, navigation, pull request, Claude
subagent and input features used daily. Herdr 2 (herdr-app + herdr-core)
replaces the TUI, but none of those features exist there. Each commit has
already been classified in `PORTING.md`. This change ports every commit
marked for porting, so the fork's behavior is available on Herdr 2 without
changing upstream code more than necessary.

## What Changes

- A personal **tree sidebar mod** replaces the shipped `spaces` + `agents`
  panels in a personal layout. It shows spaces with their agents nested as a
  tree, configurable row tokens (index, agent index, tab, tab_stripped,
  spacer, status glyphs, animated glyph lists), focused styles, extra colors,
  connectors and row gaps, and optional section hiding.
- **Sidebar navigation** through the mod's key commands: jump numbers that
  skip flagged spaces with `0` reaching the tenth, agent numbering across the
  whole tree, previous/next entry, and moving the current entry.
- **Token links**: tokens carry clickable links reported through core
  terminal labels (pane) and a core document (space), replacing
  `report-metadata --link`.
- **Claude activity tracking**: a Claude hook labels each terminal with its
  transcript path, and the sidebar reads the transcripts to show subagents
  (nested, with timing and history) and background shells (`$` rows).
- A personal **pull requests mod** polls GitHub through `gh`, shows open
  pull requests per repo with review, CI, threads, conflicts, merge queue and
  recently merged, expandable checks, colors, and GitHub rate-limit budgeting.
  It publishes the poll in a core document instead of the TUI's
  `pull_request.list` API and `pull_requests.updated` event.
- A personal **tabs mod** shows configurable agent status glyphs in tab
  labels.
- **Mouse input** app patches: back/forward buttons reach mouse-reporting
  programs, and a middle-click press focuses the pane it lands on.
- **Neovim status forwarding**: an nvim module forwards OSC 7501 from
  `:terminal` programs so an agent inside nvim still reports its status
  (replaces descendant-process detection, which Herdr 2 does not allow).
- Not included: the 19 commits marked `not-ported` and the 2 `blocked`
  resume commits (#20, #57), which need a herdr-core change agreed with the
  maintainer. Tooling commits (Makefile, openspec) are already done.

## Capabilities

### New Capabilities
- `sidebar/space-tree`: spaces as a tree with nested agents, connectors, row gaps, worktree grouping, section visibility.
- `sidebar/row-tokens`: configurable row tokens, status glyphs and animation, focused styles, extra colors.
- `sidebar/navigation`: jump numbers with skipped spaces, agent numbering across the tree, entry stepping and moving through key commands.
- `sidebar/token-links`: clickable links on row tokens from core labels and documents.
- `agents/claude-activity`: Claude subagent and background shell tracking from transcripts, and their sidebar rows.
- `pull-requests/github-poll`: GitHub pull request polling within rate limits, published as a core document.
- `pull-requests/sidebar-section`: the pull requests panel: grouping, statuses, checks, merge queue, recently merged, colors.
- `tabs/agent-status`: agent status glyphs in tab labels.
- `input/mouse-buttons`: back/forward buttons and middle-click focus in terminal panes.
- `integrations/nvim-status-forwarding`: OSC 7501 forwarding from Neovim terminals.

### Modified Capabilities
- None (no existing specs).

## Impact

- Personal mods (`tree-sidebar`, `pull-requests`, `tab-status`) and a
  personal layout, developed under the git-ignored `.local/mods/` and linked
  into the app home; no upstream mod is edited.
- `keys.json` bindings for the mods' commands.
- A Claude Code hook (`SessionStart`) writing `hc label`.
- Core documents `ofir.space-meta` and `ofir.pull-requests`;
  terminal labels `claude.transcript` and `ofir.link.*`.
- herdr-app Rust: `src/terminal.rs` mouse handling (#10, #13).
- Outside this repo: `herdr-plugins/herdr-nvim-nav` Neovim module (#1).
- Runtime dependencies: `gh` CLI for pull requests; Neovim 0.12 for #1.
