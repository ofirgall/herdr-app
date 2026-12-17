# Design

## Context

See proposal.md (Why) and `PORTING.md` for the per-commit mapping.

Constraints that shape the approach:

- herdr-core is a runtime, not a multiplexer: no screen or process-tree
  detection, no vendor-specific logic. Agent status arrives only through
  OSC 7501; changes to core need the maintainer's agreement. So everything
  here lives in the app (mods, two small Rust patches), in hooks, and in core
  labels and documents that already exist.
- Mods are trusted QuickJS code with the `herdr` module (`spaces()`,
  `agents()`, `terminals()`, `exec`, `hc`, `readTextFile`, `watchFolder`
  (local only), `shared`/`setShared`, `nextCommand`, `theme()`), `fetch`,
  `localStorage` and `fs/promises` (`readFile`, `readdir`, `exists`; no
  offset reads, no `stat`).
- Theme files hold only background/foreground/selection/cursor/ansi colors.
- Shipped mods under `defaults/mods/` are rewritten by every build, so they
  can't be edited in place.
- External contributor guardrail: no upstream issues or PRs from this work.

## Goals / Non-Goals

**Goals:**
- Personal mods that reproduce the fork's sidebar, PR and tab behavior, with
  no edit to shipped mods.
- State that more than one window or agent needs (skip flags, space links,
  PR poll) lives in core documents, so it survives restarts and is shared.
- Keep redraw cost proportional to visible change (animation and file
  watching only when something visible needs them).

**Non-Goals:**
- Resume wrappers (#20, #57): blocked on core.
- Porting TUI internals (#19, #21, #22) or docs-only commits.
- Publishing the mods; they stay personal.

## Decisions

1. **Three personal mods, not one.** `tree-sidebar` (space tree, tokens,
   navigation, links, Claude activity), `pull-requests`, `tab-status`. Each
   maps to a layout slot the shipped layout already has (sidebar panel,
   sidebar section, tab bar). One big mod was rejected: a PR poll failure or
   a tab change would redraw the whole sidebar. Claude activity stays inside
   `tree-sidebar` because its rows nest under agent rows; it is a separate
   JS module file (`claude.js`) inside that mod.

2. **Start from copies of shipped mods.** `tree-sidebar` starts from
   `defaults/mods/spaces` + `agents`, `tab-status` from `tabs`, so click,
   drag and context-menu behavior stay identical. Diverging from upstream
   later is accepted; a `UPSTREAM.md` in each mod records the copied app
   version so upstream changes can be re-diffed.

3. **Sources in `.local/mods/`, linked into the app home.** Mod sources live
   in the git-ignored `herdr-app/.local/mods/<name>/` and the personal
   layout in `.local/layouts/ofir.json`. `make link-mods` (new Makefile
   target) symlinks them into `~/.config/herdr-app/{mods,layouts}`; the
   existing `share-config` then shares them with the dev home. A separate
   repo was considered; it can be extracted later with no design change.

4. **Options in layout props; extra colors as props.** All tokens, glyphs,
   connectors, gaps and colors are `props` of the layout block. Colors not in
   theme files default to values derived from `herdr.theme()` ansi colors.

5. **State placement.**
   | State | Where | Why |
   |---|---|---|
   | skip-index flag, space links | doc `ofir.space-meta` keyed by space id | shared by windows and agents, survives restart |
   | per-space expand toggle | `localStorage` | window presentation only |
   | subagent list mode, checks expansion | mod memory | spec says not persisted |
   | agent links | terminal label `ofir.link.<token>` | set by the program in that terminal, cleared with it |
   | transcript path | terminal label `claude.transcript` | same |
   | PR poll + lease | doc `ofir.pull-requests` | single poller, readable by agents |

   Names use an `ofir.` prefix (`claude.` for the transcript, matching its
   origin) so they never collide with `herdr.` labels.

6. **Navigation through mod commands.** Digit keys, entry stepping, moving
   and agent numbering are bound in `keys.json` to `tree-sidebar.<command>`;
   the mod resolves the target from its own tree and runs app commands
   (`space.select`, `agent.focus`, `space.move`, `tab.move`). The tree order
   lives only in the mod, so the app's own numbering can't disagree.

7. **Claude transcript reading.** `watchFolder` on the session directory
   wakes the mod; the transcript is read incrementally with
   `exec("tail", ["-c", "+<offset>", path])` and the offset kept per
   terminal (rejected: `readFile` of the whole transcript per change, which
   grows to tens of MB). On Windows, where `tail` is missing, fall back to
   `readFile` with a size cap and a notice. The parsing logic is a JS port of
   the fork's `src/subagents/{claude,attribution,shells}.rs`.

8. **PR poller lease.** The poller writes `{owner, expires, data}` to
   `ofir.pull-requests`; a window polls only if the lease is expired or its
   own, and renews it each poll. Windows without the lease render from doc
   events. GraphQL queries are ported from the fork's `src/app/pull_requests*`
   and `herdr-plugins/herdr-pr-board`.

9. **Native animation.** List glyphs use the element API's `.frames(list, ms)`,
   which runs natively only while drawn on one shared clock (the mod manual
   forbids timer-driven spinners). The only timer is a 1 s tick for subagent
   elapsed time while a running subagent row is visible.

13. **Core documents through `hc connect`.** Mods have no doc API and receive
    no doc events. `doc.js` pipes one JSON-RPC line into `hc connect` through
    `sh` (exec stdin is null) for `doc.get`/`doc.set` (compare-and-set on
    version), and follows changes with a bounded `hc events --json --doc <name>`
    long-poll guarded by a watchdog under the 600 s exec cap. Windows (no
    `sh`) polls `doc.get` instead.

14. **No cross-mod imports.** The module resolver rejects paths outside the
    mod root, so files shared between mods (`glyphs.js`, `doc.js`) are copies
    kept equal by a sync test.

Implementation detail (module APIs, props table, keys, waves):
`.local/plan/mods-architecture.md`.

10. **App patches on a local branch.** #10 and #13 are small changes in
    `src/terminal.rs` (map `MouseButton::Navigate` to ghostty buttons 8/9;
    focus the pane on middle press). They are kept on a local `ofir/port`
    branch of herdr-app rebased onto upstream releases and installed with
    `make install`. Upstreaming is left to a GitHub Discussion, per the
    contributor guardrail.

11. **Claude hook as a script.** `~/.claude/hooks/herdr-transcript.sh`
    reads the hook JSON from stdin, extracts `transcript_path`, and runs
    `hc label`. Registered for `SessionStart` (sources startup, resume,
    clear, compact) in `~/.claude/settings.json`.

12. **Neovim module in `herdr-plugins/herdr-nvim-nav`.** Lua using
    `TermRequest` + `nvim_ui_send`, loaded only when `HC_TERMINAL_ID` is set.

## Risks / Trade-offs

- [Claude transcript format changes] → parsing skips unknown entries;
  rows degrade to none rather than errors (spec: unreadable records).
- [`exec("tail")` per change is a process spawn] → debounce watch events
  (250 ms) and skip terminals whose rows are collapsed or off-screen.
- [Copies of shipped mods drift from upstream] → `UPSTREAM.md` version note
  and a re-diff step on app updates.
- [Symlinked mods and Windows] → `share-config` already uses native
  symlinks; untested on Windows, same as the rest of the Makefile.
- [Doc write contention between windows] → only skip toggles and the PR
  lease write; use `doc.get` version for compare-and-set where available,
  otherwise last write wins (acceptable for these values).
- [App patch rebases] → patches are two small hunks; re-test with
  `make run` after each upstream update.
- [Does Claude Code emit OSC 7501?] → if not, agent status for Claude needs
  the shipped integration; tracked as an open question, it does not change
  this design (sidebar reads `agents()` either way).

## Migration Plan

1. Build each mod in the dev window (`make run`) on the dev core.
2. Switch the installed app to the personal layout by linking it; the
   shipped `main.json` stays available as a fallback layout.
3. Rollback: remove the symlinks (or select `main.json`); docs and labels
   are inert without the mods.

## Open Questions

- Does Claude Code or cursor-agent emit OSC 7501 itself (affects only
  whether status shows, not this design)?
- Exact linger and fold defaults (taken from the fork's config defaults).
