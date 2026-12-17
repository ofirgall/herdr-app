# Proposal

## Why

The phone app (`mobile-web/app`) shows agents, a flat space list and terminals, but none of what the desktop's sidebar, hover cards, pull-requests panel, resume picker, new-space dialog, fork and ez-worktree mods tell the person. Away from the desk the person can answer an agent but cannot see which branch it is on, whether its PR is red, what it last said, or start the next piece of work. Now that the shared model package (`shared-agent-model`) and the host data API (`mobile-host-data`) are being planned, the phone can reach **information parity** with the desktop: the same information, in a phone-native layout (decision 1 of the shared brief). The design input is `ux-spec.md` in this folder; where it disagrees with the brief's decisions, the decisions win.

## What Changes

- **Theme and shell.** Replace the GitHub-dark tokens with the ofirkai palette (done green `#3fb97f` everywhere). Tab bar becomes Inbox · Spaces · `+` · Pull requests · Search; Machines moves behind a machine chip in every top-level header. Adds a shared bottom-sheet component, toasts, long-press/`⋯` rules and status marks (sand, pulsing dot, filled/hollow check).
- **Spaces becomes the computer's tree.** Machines → groups → spaces → worktrees (inline to depth 2, deeper behind a row) → agents → subagent/shell lines, plus review rows, ez "creating" rows, "+N more" rows, PR tokens and branch ahead/behind on each space header. The base is the computer's layout (`herdr-app` doc + `herdr.space-meta`, falling back to `ofir.space-meta`), read only.
- **Phone layout overrides.** Order, grouping, phone-only groups, group rename/delete, pin, and minimize/restore of spaces and groups are stored on the phone as a list of changes applied on top of the PC layout; an Arrange screen edits them and "Reset to PC layout" drops them. The phone never writes the PC layout doc or space-meta (**BREAKING** vs the UX spec, which assumed some group edits and minimize change the computer; the brief overrides it).
- **Sheets.** Agent sheet (every field of the desktop agent hover card: title, last prompt, recap, last turn, lineage, status, model/context, branch, folder, where, PR, review, activity, links, watching; plus actions), space sheet, group sheet, machine sheet, tab sheet, PR sheet with checks and reviewer threads. Space screen lists every tab and pane. "Hide agent text" also blanks transcript text in sheets and search.
- **Pull requests tab.** The pull-requests panel as a screen, read from the `herdr.pull-requests` doc (fallback `ofir.pull-requests`); the computer stays the poller.
- **Search tab.** "Open now" (replaces today's find box) and "Past chats" (fr on every machine, run by the host through the computer's core) with a machine chip on each result, a machine filter, results that fill in as each machine answers, a per-machine hint where fr is missing or too old, a chat preview screen, and Resume (on the machine where the chat lives: in its folder or another folder on that machine).
- **Creation.** `+` sheet; three-step New space (ez projects, branch, options; one-tap confirm form); New worktree / Open worktree / Remove worktree sheets; Fork chat (always a new tab, never a split). Actions that change the computer's layout (rename, close, move a tab, remove a worktree) are shown only when the host lists them in its served actions; no sibling change provides them, so they stay hidden (see Out of scope / follow-ups). Things made on the phone appear on the PC right away because the desktop adopts them (`desktop-adopt-phone-spaces`); a phone-made space is marked new there until viewed, and never changes the PC's selected space, tab or keyboard focus, so the phone offers no background/foreground choice.
- **Inbox additions.** Renamed from Agents; rows gain name, place, subagent/shell counts, PR tokens and review progress; swipe to pin / mark seen; non-agent rows for failed ez jobs and failed watched commands.
- **Terminal additions.** Header `⋯` opens the agent sheet; header line gains branch and `#N`; notify bell; long-press text lists URLs/paths to open or copy.
- **Notifications (app side).** Settings switches and tap targets for the new push kinds the host sends (command finished, worktree ready/failed, built by `mobile-host-data`). PR pushes are not built. Diff/Changes view and ez session notes are out of scope.
- **Demo mode** shows every new surface with fake data.
- Every keyboard-only desktop feature is dropped as listed in the UX spec's parity matrix (section 7), which becomes the acceptance checklist.

## Depends on / Consumed by

- **Depends on:** `shared-agent-model` (#1: `@herdr/agent-model` modules per its design D5, `herdr.*` names, ez/fr as dependencies, Can's approval), `mobile-host-data` (#2: the data stream, read routes including chat preview and worktrees, served-actions list, actions, push kinds), `desktop-adopt-phone-spaces` (#3: the desktop adopts phone-made spaces and tabs; `adoption.pendingSpaces`).
- **Consumed by:** none of the sibling changes.
- **Implementation order:** #1 → #3 and #2 (in parallel) → #4. Phase 1a (theme, shell) can start any time; phase 1b onward needs #1; host-backed features need #2 and degrade per design D11 until it lands; pending spaces need #3 task 4.1 (task 0.4).
- **Archive order:** `add-mobile-web-mvp` and `add-mobile-onboarding-and-push` first (they create `mobile-web/spaces-browser`, `mobile-web/agents-inbox` and the other capabilities this change modifies), then `mobile-host-data`, then this change.

## Capabilities

### New Capabilities
- `mobile-web/app-shell`: theme tokens, tab bar, machine chip, bottom sheets, toasts, status marks, gestures, offline/host-down banners.
- `mobile-web/phone-layout`: the phone's override list on top of the PC layout, Arrange screen, Reset to PC layout.
- `mobile-web/agent-sheet`: the agent detail sheet, its actions, transcript-text privacy.
- `mobile-web/space-details`: Space screen, space sheet, tab sheet, group sheet, machine sheet.
- `mobile-web/pull-requests`: Pull requests tab, PR sheet, checks and reviewer threads.
- `mobile-web/search`: Open now, Past chats, chat preview, Resume.
- `mobile-web/space-creation`: `+` sheet, New space flow, worktree new/open/remove sheets.
- `mobile-web/chat-fork`: forking a Claude chat from the phone into a new tab.

### Modified Capabilities
- `mobile-web/spaces-browser`: the flat list becomes the tree with groups, nesting, PR and git state; tabs move to the Space screen; the read-only rule extends to space-meta and the PR doc; the find box moves to Search.
- `mobile-web/agents-inbox`: renamed Inbox; richer row; swipe actions; non-agent rows.
- `mobile-web/agent-launch`: New agent opens prefilled from a space's `+` and from the `+` sheet.
- `mobile-web/terminal-view`: header sheet, branch/PR line, notify bell, text-token sheet.
- `mobile-web/push-notifications`: Settings switches and tap targets for the new kinds (the host side is `mobile-host-data`'s delta).
- `mobile-web/web-panes`: web panes are listed on the Space screen and the space sheet, not in the Spaces list.

`spaces-browser`, `agents-inbox`, `agent-launch`, `terminal-view` and `push-notifications` live in the unarchived changes `add-mobile-web-mvp` and `add-mobile-onboarding-and-push`; those must be archived before this change is. In particular the MODIFIED deltas to `spaces-browser` and `agents-inbox` cannot be archived until those capabilities exist under `openspec/specs/` (see Depends on / Consumed by).

## Out of scope / follow-ups

Hidden on the phone until a later change makes the host serve them (the UI checks `snapshot.actions`, so they appear without a phone update):
- Rename a space or tab, and "Let Herdr name this tab again".
- Close a space or tab (closing one pane, which kills its terminal, is in scope).
- Move a tab to another space, move an agent to its detected worktree, send back to parent.
- Remove a worktree (its sheet is built against a fake host but never shown).

Not built (brief decisions): the Diff/Changes view, PR push notifications, ez session notes, fork as a split, and editing the computer's groups or minimized state from the phone.

## Impact

- **Code:** `mobile-web/app/src/ui/**` (App, route, components, styles, every screen; new screens and sheets), `mobile-web/app/src/core/` (space-meta and PR doc reads, tree base), new `mobile-web/app/src/layout-overrides/`, `mobile-web/app/src/host/` (client for the host data API), `mobile-web/app/src/demo/**`, `mobile-web/README.md`. No host code: the host side is `mobile-host-data`.
- **Dependencies:** see Depends on / Consumed by. The interfaces used are in `design.md` D2–D4, reconciled with the sibling plans.
- **No herdr-core changes.** The phone keeps writing only `herdr.seen` and `herdr.pinned` labels and running/killing/typing into terminals; everything else it asks of the computer goes through named host actions.
- **Compatibility:** existing routes (`#/`, `#/t/...`, `#/w/...`, `#/spaces`, `#/new`, `#/machines`) keep working, so old notification URLs still open. Machines without the host API or without space-meta still get a working tree from the layout doc alone.

- **Approval (task 0.1), 2026-12-17:** fork-only project (`ofirgall/herdr-app`); shared-agent-model's approval task is recorded as fork-only, no upstream approval sought.
