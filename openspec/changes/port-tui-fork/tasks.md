# Tasks

Each mod keeps its pure logic (tree building, numbering, parsing, budgeting)
in plain JS modules with `bun test` files beside them; rendering is verified
with `herdr-app check <mod folder>` and in the dev window (`make run`).
Update the matching `PORTING.md` rows as each group lands.

## 1. Scaffolding

- [x] 1.1 Create `.local/mods/{tree-sidebar,tab-status,pull-requests}/` by copying `defaults/mods/{spaces,tabs}` (tree-sidebar also merges `agents`), rename in each `mod.json`, add `UPSTREAM.md` with the copied app version; verify `herdr-app check` passes for all three
- [x] 1.2 Create `.local/layouts/ofir.json` from `defaults/layouts/main.json` using the three mods in place of `spaces`, `agents`, `tabs`; verify `layout.switch ofir` in the dev window shows them
- [x] 1.3 Add `make link-mods` to the Makefile (symlink `.local/mods/*` and `.local/layouts/*` into the installed app home, idempotent) and a `make test-mods` target running `bun test .local/mods`; verify both run cleanly twice and `make share-config` then links them into the dev home
- [x] 1.4 Add the `.local/mods` workflow and new targets to `PORTING.md` quick reference; verify the documented commands run as written

## 2. Space tree (sidebar/space-tree)

- [x] 2.1 Implement `tree.js`: build the space → agent tree from `spaces()` and `agents()` ordered by `tab_index`, with worktree grouping by repository; verify `bun test` covers ordering, empty spaces and worktree groups
- [x] 2.2 Render nested rows with configurable connectors (glyphs, width) and row gaps (`subspace_row_gap`, `row_gap_after_agents_only`, gap after worktree group); verify in the dev window against the spec scenarios
- [x] 2.3 Add agent children mode prop (`off`/`collapsed`/`expanded`) and per-space toggle persisted in `localStorage`; verify a collapsed space stays collapsed after `make run-restart`
- [x] 2.4 Add focus highlight with configurable start column (row, after connector, at connector) and the hide-space-status prop; verify visually in the dev window
- [x] 2.5 Wire row clicks to `space.select` / `agent.focus`; verify clicking an agent in another space focuses its pane

## 3. Row tokens (sidebar/row-tokens)

- [x] 3.1 Implement `tokens.js`: token list composition with no separator, `spacer` alignment, `index` format with `{}` validation, `tab_stripped` with prefix override; verify `bun test` for each token and the invalid-format fallback
- [x] 3.2 Implement status glyph maps with list glyphs animated by a timer that runs only while an animated glyph is visible; verify `bun test` for frame stepping and that the timer loop exits when no agent is working (log check)
- [x] 3.3 Add token colors and extra color props (index, index_focused, tab, agent_index, agent_index_focused) with `theme()`-derived defaults, plus focused styles and focused tab bold; verify in the dev window with a custom props set
- [x] 3.4 Document every prop in `.local/mods/tree-sidebar/README.md` with defaults; verify each documented prop changes the rendering when set in `ofir.json`

## 4. Navigation (sidebar/navigation)

- [x] 4.1 Implement `numbering.js`: jump numbers 1..9,0 skipping flagged spaces, agent numbers across the tree, next/prev with wrap, entry stepping from the space's focused agent; verify `bun test` against the spec scenarios
- [x] 4.2 Store skip flags in doc `ofir.space-meta` (read on start, follow doc events, write on toggle); verify toggling in one window updates a second dev window
- [x] 4.3 Handle `nextCommand()` for `space-0..9`, `agent-1..9`, `next/prev-agent`, `next/prev-entry`, `move-up/down`, `toggle-skip`, `toggle-subagents`, mapping to `space.select`, `agent.focus`, `space.move`, `tab.move`; reveal off-screen rows; verify each command from the dev window
- [x] 4.4 Add the bindings to the installed `keys.json` (fork key choices) and list them in the mod README; verify `keys.error` is absent and each key works

## 5. Token links (sidebar/token-links)

- [x] 5.1 Read agent links from `ofir.link.<token>` labels via `terminals()` and space links from `ofir.space-meta` `links`, accepting only http/https; verify `bun test` for scheme filtering
- [x] 5.2 Render linked tokens with `token_link_underline` and click modes `click`/`modifier`/`off`, opening through the app's link opener only on the token's visible text; verify `hc label <t> ofir.link.branch=https://…` makes the token clickable and clearing the label removes it
- [x] 5.3 Add a small `ofir-link` shell helper (`ofir-link <token> <url>` → `hc label "$HC_TERMINAL_ID" ...`, `--space` writes the doc) under `.local/bin/`; verify both forms from a dev-window terminal

## 6. Claude activity (agents/claude-activity)

- [x] 6.1 Write `~/.claude/hooks/herdr-transcript.sh` (no-op without `HC_TERMINAL_ID`) and register it for `SessionStart` in `~/.claude/settings.json`; verify by piping a sample hook JSON with `HC_SESSION=herdr-dev` set and reading the label with `make -C ../herdr-core run ARGS="ls --json"` (no real Claude run without asking)
- [x] 6.2 Port `subagents/claude.rs` + `attribution.rs` to `claude.js`: parse subagent records, nesting, done state, resume leftovers as interrupted; verify `bun test` with fixtures copied from the fork's tests
- [x] 6.3 Port `shells.rs` to `shells.js`: background shell start/end from transcript lines; verify `bun test` with fixture lines
- [x] 6.4 Implement the reader: `watchFolder` on the session dir, 250 ms debounce, incremental `exec("tail", ["-c", "+N", path])` per terminal, Windows `readFile` fallback with size cap, skip malformed or partial records; verify `bun test` for offset bookkeeping and a manual append test on a fixture file
- [x] 6.5 Render subagent and `$` shell rows under agents: type, truncated description, state, timing, linger then history, list mode toggle, fold `+N more`, `shell`/`shell_focused` colors, click focuses parent, hidden when parent exits; verify with a fixture transcript labeled on a dev terminal
- [x] 6.6 Live smoke with Claude Code (haiku) in the dev window spawning a subagent and a background shell; ask the user before running (costs money); record results in `PORTING.md`

## 7. Pull requests (pull-requests/github-poll, pull-requests/sidebar-section)

- [x] 7.1 Implement `repos.js` (repositories from space folders' remotes, deduplicated) and `budget.js` (interval from remaining GraphQL points, reserve, backoff); verify `bun test`
- [x] 7.2 Port the GraphQL query and response mapping from the fork's `src/app/pull_requests*` / `herdr-pr-board` into `github.js` using `exec("gh", ["api","graphql",...])` with timeout and gh-missing notice; verify `bun test` on recorded responses and one manual poll
- [x] 7.3 Implement the lease and doc publishing in `ofir.pull-requests`; verify with two dev windows that only one runs `gh` (log) and both render the same data, and that `doc.get` over `hc connect` returns it
- [x] 7.4 Render the panel: repo groups, review/CI/threads/conflict glyphs, checks toggle at right edge, merge queue, recently merged window, click opens URL, color props; verify in the dev window on a repo with open PRs
- [x] 7.5 Add the panel to `ofir.json` and document props in its README; verify `herdr-app check` and layout switch

## 8. Tab status (tabs/agent-status)

- [x] 8.1 Add the most-urgent-status glyph to tab labels with placement and color props, sharing the glyph map format (and animation helper) with tree-sidebar; verify `bun test` for urgency order and visually that shipped tab behavior (select, close, rename, drag) is unchanged

## 9. Mouse input app patches (input/mouse-buttons)

- [x] 9.1 Create local branch `ofir/port` in herdr-app; map `MouseButton::Navigate` back/forward to ghostty buttons 8/9 in `src/terminal.rs` press/release paths when mouse reporting is on; add a unit test for the encoded sequence; verify `make test`
- [x] 9.2 Focus the pane on middle-button press while keeping the forward; add a test; verify `make test` and by middle-clicking an unfocused pane in the dev window
- [x] 9.3 Propose the commit message to the user before committing on `ofir/port`

## 10. Neovim status forwarding (integrations/nvim-status-forwarding)

- [x] 10.1 Add the forwarding module to `herdr-plugins/herdr-nvim-nav` (guard on `HC_TERMINAL_ID` and `nvim_ui_send`, `TermRequest` forward, `TermClose` clear); verify headless with `nvim --headless` running a `:terminal` that prints `OSC 7501;state=working` inside a dev-core terminal and reading the record with `make -C ../herdr-core run ARGS="ls --json"`
- [x] 10.2 Check whether cursor-agent emits OSC 7501 and note the result in `PORTING.md` #1

## 11. Integration

- [x] 11.1 Run `make link-mods`, switch the installed app to `ofir` layout, use it for a working session; verify no `*.error` files and update all ported `PORTING.md` rows to `done`
- [x] 11.2 `make run-clean-config` still opens the shipped layout with none of the personal mods; verify visually

## Workflow follow-up

- Archive the change with `/opsx:archive` once all groups are done.
