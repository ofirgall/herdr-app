# Parity walk (task 12.1)

Walked against `herdr-app-phone`, branch `feat/mobile-feature-parity` (code under `mobile-web/app/src/**`, tests under `mobile-web/app/test/**`, host under `mobile-web/host/src/data/**`, shared `agent-model`). Source tables: ux-spec section 7, with the design D1 amendments and the final decisions applied: group edits and minimize are phone-only; forks are tab-only; no diff/changes view; rename, close, move-tab, send-back, auto-rename reset and remove-worktree are hidden unless the host offers them (`blocked on provider`); PR push notifications, ez session notes and keyboard-only mods are dropped.

Status values: `done` (phone surface, source file, one proving test), `done (demo)` (evidence is a demo-only path), `dropped` (reason), `blocked on provider` (what the host lacks), `gap` (what is missing). A row is `done` only where code renders that piece of information. Rows that mix parts name the status per part; for the counts a row takes its worst status (gap, then blocked, then done, then dropped). No `done (demo)` was used: every `done` row has non-demo evidence. A few `done` rows have a model-level test only (noted in the row).


### 7.1 tree-sidebar: space header

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Space name (weight and color by main / worktree, active) | Card header line 1; worktrees lighter weight; active space has the active border and title color | gap: main/worktree weight is done (`styles/tree.css` `.tcard.wt .sname`), but `SpaceNode.active` is never set by `model/tree.ts`, so `.tcard.active` (border and title color) never applies. See the active-space row below |
| Jump number (`index`) | — | dropped: keyboard (`ctrl-alt-N` target) |
| Branch (hidden when default or equal to the name) | Header line 2; shown for the default branch too (hidden only when equal to the name). Sheet: Where | done: `rows/SpaceCard.tsx` `SpaceHeader` `.branch`, `sheets/SpaceSheet.tsx` Where; `test/model/tree.host.test.ts` |
| Ahead `↑N`, behind `↓N` | Header line 2, same colors. Sheet: Where | done: `SpaceHeader` `.ahead`/`.behind`, `SpaceSheet` Where; `test/model/tree.host.test.ts` (data; the render has no UI assertion) |
| Notify bell and tooltip "Watching a command: you'll be notified when it finishes" | Bell in header line 1; sheet pill "watching N command(s)"; Space screen marks the tab | done: `SpaceHeader` `.bell`, `sheets/parts.tsx` `Pills`, `screens/Space.tsx` `.sp-bell`; `test/ui/space-sheets.test.tsx` ("watching") |
| Status counts when folded (dot per status) | Folded card header: dot and count per status | done: `StatusCounts` in `SpaceHeader`; `test/ui/spaces.test.tsx` ("a card's chevron folds only its agents") |
| PR tokens beside the branch (conflict, CI, threads, bot threads, review, merged, queued, draft mark, `#N`) with tooltips | Header right: up to three most urgent glyphs and `#N`; full set and words in the space sheet's PR block and the PR sheet | done: `rows/Tokens.tsx` `PrTokens`, `sheets/parts.tsx` `PrStrip`; `test/model/tree.pr.test.ts`, `test/ui/spaces.test.tsx` (#N opens the PR sheet) |
| CI running pulse | Same glyph pulses (static under reduced motion) | gap: `.tok.pulse` in `styles/tree.css` animates with no `prefers-reduced-motion` guard (the PR screen's `.pr-glyph.pulse` has one); header glyph should be static under reduced motion |
| `+` (new agent / new tab) and its tooltip | Header `+`; space sheet's primary action; label "New agent" or "New tab" by the same rule. Space `+` opens New agent prefilled with one confirm tap (D1 q9) | gap: the header `+` does `navigate({name:"new"})` with no machine or space (`SpaceHeader`), so it is not prefilled; the space sheet's "New agent" and the Space screen `+` are prefilled (`newAgentHref`; `test/ui/space-sheets.test.tsx`). No "New tab" label rule in the header |
| Minimize `−` / Restore `+` | Phone-only: space sheet "Minimize on this phone" / "Restore"; "Hide on this phone" in Arrange | done: `sheets/SpaceSheet.tsx` `toggleMinimized`, `screens/Arrange.tsx` eye toggle; `test/ui/space-sheets.test.tsx` ("Minimize on this phone writes a phone change only"), `test/ui/arrange.test.tsx` |
| Fold chevron | Chevron | done: `SpaceHeader` `.fold-btn`; `test/ui/spaces.test.tsx` |
| Header band and divider colors | Card header gradient and line (`--band`, `--band-line`) | done: `styles/tree.css` `.thead`, tokens in `styles.css`; `test/ui/theme.test.ts` (tokens; no render test) |
| Active space border | Card border in `--active-border` | blocked on provider: the desktop's `herdr-app` document carries no active space (design D5 finding; `src/mirror.rs` writes only each tab's `focused` pane), so `node.active` has no source. CSS `.tcard.active` is ready |
| Blocked card glow | Pink border and glow on the card | done: `.tcard.blocked` in `styles/tree.css`, class set in `SpaceCard`; `test/ui/spaces.test.tsx` ("blocked count") |
| Fresh (green) card for a space an ez job made | Green border and "new" tag until opened | done: `SpaceHeader` `.newtag`, `.tcard.fresh`, `model/tree.ts` `fresh`; `test/model/tree.pending.test.ts` ("a fresh label marks the space", "opened on the phone: not new"); `test/ui/space.test.tsx` (opening marks opened) |
| Plain tooltip: name, "branch X", folder | Space sheet | done: `sheets/SpaceSheet.tsx` header and Where block; `test/ui/space-sheets.test.tsx` ("facts") |
| Drag space onto space (reorder), right third "↳ nest" | Arrange (phone-only reorder). Nesting by hand: dropped | done (reorder): `screens/Arrange.tsx` grip drag, `model/arrange.ts`; `test/ui/arrange.test.tsx` ("reordering within a group stores a move"). Nest-by-hand: dropped (rewrites the computer's space-meta parents; the phone shows nesting, does not edit it) |
| Drag space onto a group header | Arrange (phone-only) and "Move to group ›" in the space sheet (phone-only) | done: `Arrange.tsx` drop on group, `SpaceSheet.tsx` `MoveToGroupSheet`; `test/ui/arrange.test.tsx` (setGroup), `test/ui/space-sheets.test.tsx` ("Move to group … on the phone only") |
| Elbow connectors between a space and its worktrees | Nested cards on a rail | done: `.tcard .nest` border-left rail in `styles/tree.css`, `SpaceCard` `Child`; `test/ui/spaces.test.tsx` ("worktrees nest to depth 2") |
| Row gaps (`row_gap`, `subspace_row_gap`) | 8 px between cards; not configurable | dropped: not a setting on the phone; cards use a fixed 6 px gap (`.tcard` margin), no information lost |

### 7.2 tree-sidebar: space hover card → space sheet

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Number tile (jump number, tree glyph for a worktree, "·") | Tile with a worktree icon or the initial; the number is dropped | done: `SpaceSheet` `.sp-tile`; `test/ui/space-sheets.test.tsx` ("a worktree says what it is a worktree of"). Number: dropped (keyboard) |
| Name, copy on click | Sheet block 1, tap copies | done: `SpaceSheet` `Copyable` name; `test/ui/space-sheets.test.tsx` ("facts") |
| "worktree of X" | Sheet block 1 | done: `SpaceSheet` `.sp-note`; `test/ui/space-sheets.test.tsx` ("a worktree says what it is a worktree of") |
| "+ New agent" / "New tab" button | Primary action | done: `SpaceSheet` "New agent" (prefilled via `newAgentHref`); `test/ui/space-sheets.test.tsx` ("offers New agent, Arrange, …"). New tab is on the tab sheet (7.9) |
| A pill per status "N status" | Block 2 | done: `sheets/parts.tsx` `Pills`; `test/ui/space-sheets.test.tsx` ("facts") |
| "Agents · N" list while folded: dot, name, detail, age, focused highlight, "+N more" | Block 3 | gap: list, dot, name, detail, age and "+N more" render (`SpaceSheet` Agents block; `test/ui/space-sheets.test.tsx` "folded: the agents are listed, up to 6, then +N more"), but there is no focused highlight (see the 7.3 focused-row gap) |
| PR box: glyph (PR or merged), `#N`, title, color by state | Block 4 | done: `SpaceSheet` Pull request block (`PrStrip`); `test/ui/space-sheets.test.tsx` ("facts") |
| "Tabs · N": number, program icon, name, other programs, folder, active highlight, "+N more"; click selects | Block 5; tap opens the tab's terminal. Also the whole Space screen | gap: `SpaceSheet` lists only tabs without an agent (`tabsPlain` filter), with number, name, other programs, folder, "+N more", but no program icon and no active highlight (the doc has no active tab, D5). The Space screen lists every tab and its panes (`test/ui/space.test.tsx`) |
| Branch with `↑N ↓N`, copy | Block 7 | done: `SpaceSheet` Where; `test/ui/space-sheets.test.tsx` ("facts") |
| Folder, copy | Block 7 | done: `SpaceSheet` Where; `test/ui/space-sheets.test.tsx` ("facts") |
| Machine | Block 7 | done: `SpaceSheet` Where; `test/ui/space-sheets.test.tsx` ("facts") |

### 7.3 tree-sidebar: agent row

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Agent number, focused color | — | dropped: keyboard (`ctrl-N` target) |
| Status mark: sand (working), pulsing dot (blocked), filled check (done), hollow check (idle), blank (unknown) | Same marks, section 8.3 | done: `ui/components.tsx` `StatusMark`, `ui/anim.ts`; `test/ui/status-mark.test.tsx` |
| Name (pane name, else named tab, else program) | Row line 1 | done: `rows/AgentRow.tsx` `.name`, `model/tree.ts` `agentNode`; `test/model/tree.test.ts` ("names an agent by its named tab, else its program") |
| Detail (terminal title when it adds something) | Row line 2 | done: `AgentRow` `.detail`; `test/model/tree.test.ts` (same test) |
| Focused row fill / fade, focused title color | Fill fading right on the agent the computer has focused | gap: `.arow.focused` and `AgentView.focused` exist, but `model/tree.ts` `agentNode` never sets `focused`. The layout already parses each tab's focused pane (`core/layout.ts` `focusedTerminal`), it is just not mapped onto the agent node |
| Review count `5/8` or green check; tooltips | Row right; sheet block 13 with the sentence | done: `AgentRow` `.review`, `AgentSheet` "N of T files left to review"; `test/ui/agent-sheet.test.tsx` ("files left to review"), `test/model/tree.test.ts` |
| Own-checkout PR tokens (agent on another branch than its space) | Row right (`#N` and worst signal); sheet block 12 | done: `AgentRow` `PrTokens`, `AgentSheet` `.as-pr`; `test/model/tree.pr.test.ts` ("shows its own checkout's tokens") |
| Running subagent count (robot) with tooltip | Chip on the row; sheet Activity header | done: `AgentRow` `chip("subagent")`, `AgentSheet` `Activity`; `test/ui/spaces.test.tsx` ("a chip unfolds up to 3 lines …"), `test/host/tree-feed.test.ts` |
| Running shell count (`$`) with tooltip | Chip on the row; sheet Activity header | done: `AgentRow` `chip("shell")`, `AgentSheet` `Activity`; `test/ui/spaces.test.tsx` (same test) |
| Fold toggle "Show / Hide subagents and shells" | Tap the chips; Spaces `⋯` switch for all | done: `AgentRow` chip `onToggleLines`, `screens/Spaces.tsx` `SpacesMenu`; `test/ui/spaces.test.tsx` ("the menu switch shows the lines of every agent") |
| History toggle (clock) | Sheet Activity: Current / History | done: `AgentSheet` `Activity` tabs; `test/ui/agent-sheet-peek.test.tsx` ("shows every hover-card field … activity"); the History tab itself has no dedicated assertion |
| Plain tooltip: name, detail, "program · status · age", "branch X" | Row line 2 has program, status and age; branch in the sheet | done: `AgentRow` `.line2`, `AgentSheet` branch line; `test/ui/spaces.test.tsx` ("renders machine > group > space > agent …") |
| Ghost rows while a tab moves, lift animation | Row slides to its new card (160 ms); nothing under reduced motion | blocked on provider: tabs cannot move from the phone (no `move-tab` action in `snapshot.actions`; host serves only agent, fork, new-space, resume, watch). A tab moved on the computer re-renders in its new card with no slide animation |
| Drag agent row onto a space / group (moves its tab) | Sheet: "Move to another space…" | blocked on provider: no `move-tab` host action; `AgentSheet` offers no such item (hidden until the host lists it) |
| Drag to reorder agents within a space (tab order) | — | dropped: tab order is the computer's; the Space screen lists tabs in that order |
| Right-click → agent menu | Sheet actions (4.1) | done: `AgentRow` long-press and `⋯` open `AgentSheet`; `test/ui/spaces.test.tsx` ("long-press and ⋯ open the stub sheets"), `test/ui/agent-sheet.test.tsx` |
| Easymotion keycaps over numbers | — | dropped: keyboard |

### 7.4 tree-sidebar: subagents and shells

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Subagent line: state icon, description's first line, kind pill (not for general-purpose), timing | Unfolded lines under the agent (first level, 3 lines); sheet Activity (all) | done: `AgentRow` `Lines`, `AgentSheet` `Activity`, `rows/activity.ts`; `test/ui/spaces.test.tsx` ("a chip unfolds up to 3 lines …") |
| Subagent nesting up to depth 6 | Sheet Activity; tree shows "+N" after a first-level line | done: `AgentSheet` `activityTree` (`TREE_LEVELS` = 6, "+N deeper"); `test/ui/agent-sheet-peek.test.tsx`. The tree row only shows "+N more" after 3 lines, not "+N" per first-level line |
| Tooltip "kind: description" | The line shows both | done: `Lines` `.pill` + `.desc`; `test/ui/spaces.test.tsx` (same test) |
| Shell line: `$` or `~` chip, description else command (mono), state (spinner, check, `✕`, `!`), timing | Same lines | done: `Lines` `.kindmark` + `MARK`, `.aline.shell .desc` mono; `test/ui/spaces.test.tsx` (same test) |
| Tooltip "shell: command" / "monitor: command" | Sheet Activity: tap a shell line to expand its full command | done: `AgentSheet` `Activity` `setFull`; `test/ui/agent-sheet-peek.test.tsx` (no assertion on the expand tap) |
| "+N more" / "show fewer" at 10 | "+N more" at 3 in the tree → sheet; at 10 in the sheet | done: `Lines` `.amore`, `Activity` `ACTIVITY_CAP`; `test/ui/spaces.test.tsx` ("+N more opens the agent sheet") |
| Finished items linger 30 s | Same | done: `rows/activity.ts` `visibleLines` (`DONE_LINGER_MS`); `test/ui/spaces.test.tsx` |
| Subagent and shell colors, focused variants | `--subagent`, `--shell` | done: `styles.css` tokens, `styles/tree.css` `.aline`, `.chipx`; `test/ui/theme.test.ts`. Focused variants: dropped (no focused row, see 7.3) |

### 7.5 tree-sidebar: agent hover card → agent sheet

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Status dot and title (rename title, AI title, row name) | Block 1 | done: `sheets/AgentSheet.tsx` `.as-title`; `test/ui/agent-sheet-peek.test.tsx` ("shows every hover-card field …") |
| Last prompt bubble with `❯` | Block 2 | done: `AgentSheet` `Clamp .as-prompt` (`❯` via `styles/sheets.css`); `test/ui/agent-sheet-peek.test.tsx` ("a prompt bubble expands on tap") |
| Recap (only when newer than the reply) | Block 3 | done: `AgentSheet` `recapShows`; `test/ui/agent-sheet-peek.test.tsx` ("folds the last turn under a newer recap") |
| "Last turn" (folded under a recap; stays open per agent) | Block 4 | done: `AgentSheet` `openTurns`; `test/ui/agent-sheet-peek.test.tsx` (same test) |
| "⑂ Forked from" + link, running dot | Block 5 | done: `AgentSheet` `LineageLink`; `test/ui/agent-sheet-peek.test.tsx` ("shows every hover-card field …") |
| "⑂ N forks", up to 8, "+N more", running dots | Block 6 | done: `AgentSheet` forks block; `test/ui/agent-sheet-peek.test.tsx` ("forks count the hidden ones") |
| Link label rule (title, else prompt start, else short id) | Same | done: `LineageLink` (`label` from the host, else `linkLabel`; short id under Hide agent text); `test/ui/agent-sheet-peek.test.tsx` (hide-text test) |
| Click a link: focus, or resume in a new space | Tap: go to it, or confirm and resume | done: `AgentSheet` `tapLink` → terminal or `openResumeSheet({confirm:true})`; `test/ui/agent-sheet-peek.test.tsx` ("a running lineage link opens its terminal; a stopped one asks, then resumes") |
| "Reading the transcript…" | Block 7 | done: `AgentSheet` `.as-loading`; `test/ui/agent-sheet-peek.test.tsx` ("says Reading the transcript…") |
| Status pill "status · age" | Block 8 | done: `AgentSheet` `.as-pill`; `test/ui/agent-sheet-peek.test.tsx` |
| Model and context ("opus 5.5 · 203k context") | Block 8 | done: `AgentSheet` `.as-model`; `test/ui/agent-sheet-peek.test.tsx` |
| Branch, copy | Block 9 | done: `AgentSheet` branch `Copyable`; `test/ui/agent-sheet-peek.test.tsx` |
| Folder (`~`), copies the full path | Block 10 | done: `AgentSheet` cwd `Copyable` with `~` shortening; `test/ui/agent-sheet.test.tsx` ("shows title, status, folder, where …") |
| No transcript / other machine: title and footer only | Same reduced sheet, with a line saying why | done: `AgentSheet` `reason` / `reasonOf`; `test/ui/agent-sheet-peek.test.tsx` ("a chat with no transcript, and a codex agent, get the reduced sheet with the reason") |
| Card closes on key press, press, etc. | Not applicable: a sheet closes by swipe or scrim | dropped: hover-card behavior; the sheet closes by swipe, scrim or Escape |

### 7.6 tree-sidebar: review, creating, minimized, links, machines

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Review row for a non-agent terminal: name (pane, tab, "Review"), `5/8` or check; click focuses | Review row in the card (3.5); tap opens the terminal | done: `rows/SpaceCard.tsx` `ReviewRow`; `test/model/tree.test.ts` ("review row: left/total, named by the tab or Review"); render has no UI assertion |
| "Creating" card: pulsing dot, session name, "creating…", tooltip "ez: stage" / "ez is making this worktree" | Creating row with the stage inline (3.6) | done: `rows/CreatingRow.tsx` (`creating…` + stage; long-press note "ez is making this worktree."); `test/ui/new-space.test.tsx` ("creating rows") |
| ez failure toast "Couldn't create X" / error / click opens the log | Push + Inbox row with View log (log opens in a terminal running `less`) + pink flash on the row | done: `screens/Agents.tsx` failed-job row with error and View log (`startAgent` running `less`), `CreatingRow` `.failed` pink; `test/ui/inbox-extra.test.tsx` ("a stored failed job is a Needs-you row with the error, View log only with a log path"). The push itself is the host's (`mobile-host-data`), not checked here |
| "+N more" row with status dots; "show fewer"; tooltip "Hide minimized spaces" | "+N more spaces" row → Minimized sheet | done: `SpaceCard` `MoreRow` + `StatusCounts`; `test/ui/spaces.test.tsx` ("minimized spaces collapse into a more row that opens a sheet"). "show fewer": dropped (the sheet replaces expanding in place) |
| "+N more" hover card: header "Minimized" and count, the hidden spaces as cards, Restore | Minimized sheet | done: `SpaceCard` `MinimizedSheet` (title "Minimized · N", name, counts, Restore on this phone); `test/ui/phone-marks.test.tsx` ("… +N more row with the phone mark; Restore brings it back"). Items are rows, not full cards |
| Linked tokens (`ofir.link.*`, space `links`), underline, click modes | Tappable tokens; Links block in sheets. Click modifiers dropped | done: `rows/Tokens.tsx` `LinkTokens`, `SpaceSheet` Links block; `test/ui/spaces.test.tsx` ("tapping a link token opens the URL and not the terminal"). Click modifiers: dropped (no modifiers on a phone) |
| Machine section header: name, `+`, chevron; folded state | Machine header | done: `screens/Spaces.tsx` `MachineSection`; `test/ui/spaces.test.tsx` ("an unreachable machine folds to its header with a reason and Retry") |
| "New space there" row of an empty machine | Empty machine state with [New space there] | done: `MachineSection` `.no-spaces`; `test/ui/spaces.test.tsx` ("a machine with no spaces says so and offers New space there") |
| Rail mode (narrow sidebar: initials, numbers) | — | dropped: desktop width mode; the phone has one width |
| Worktree auto-move of an agent's tab (worktree_spaces) | Happens on the computer; the phone sees the tab in its new space. Sheet action "Move to X" when detected but not moved | blocked on provider: the phone sees the tab in its new space (tree follows the layout), but "Move to X" needs a `move-tab` host action that no host lists. Not drawn |
| `toggle-skip` (leave a space out of jump numbers) | — | dropped: keyboard |
| Text sizes, glyph font, connector text, highlight_from props | — | dropped: desktop settings; the phone has its own type scale (section 8) |

### 7.7 Sidebar groups (WIP)

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Group header: italic name, `+` ("New space in X"), chevron | Group header | gap: name, chevron and phone mark render (`rows/SpaceCard.tsx` `GroupHeader`; `test/ui/spaces.test.tsx`), but the header `+` is labelled "New space in X" and calls `navigate({name:"new-space"})` without `group` or machine. Only the group sheet's "New space in X" carries the group (`sheets/GroupSheet.tsx`; `test/ui/new-space.test.tsx` "opened from a group") |
| Folded: status dots and counts (count only above 1) | Folded header: counts for every status, plus "N spaces" | done: `GroupHeader` `StatusCounts` + `.gnote`; `test/ui/spaces.test.tsx` ("folding a group keeps counts and the blocked agent visible in its header") |
| Jump number on a folded group; "peek" tag and behaviour | — | dropped: keyboard |
| "Ungrouped" header, last, only with groups, never folds, `+` "New space" | Same | done: `GroupHeader` (no chevron for Ungrouped), `model/tree.ts`; `test/model/tree.test.ts` ("folded group … Ungrouped never folds"), `test/ui/spaces.test.tsx` |
| Empty group keeps its header | Same, with "empty" | done: `GroupHeader` `.gnote` "empty"; `test/model/tree.test.ts` ("groups in the doc's order with an empty group kept"); the "empty" text has no UI assertion |
| "+N more groups" row; hover card "Minimized", each group with name, dots, Restore | "+N more groups" row → sheet | done: `MoreRow` (`what: "groups"`) + `MinimizedSheet`; `test/model/tree.test.ts` ("minimized groups fold into a more-groups row at the end of the machine"); the render has no UI assertion |
| Rail cells (initial / number), tooltips | — | dropped: rail mode |
| Group menu: New group, Rename, Minimize / Restore, Delete | Group sheet (phone-only: changes the phone's own layout, never the computer) | done: `sheets/GroupSheet.tsx`; `test/ui/space-sheets.test.tsx` ("header: name, machine, counts, pills; fold, rename, minimize and delete act on the phone"), `test/ui/arrange.test.tsx` ("renames and deletes a computer group on the phone only") |
| Ungrouped menu: New group only | Same | done: `GroupSheet` ungrouped branch; `test/ui/space-sheets.test.tsx` ("Ungrouped offers New group only") |
| "Move to group ›" list: groups, Ungrouped, New group… | Space sheet → list (phone-only) | done: `SpaceSheet` `MoveToGroupSheet`; `test/ui/space-sheets.test.tsx` ("Move to group lists the computer's groups and Ungrouped …", "New group… needs a name …") |
| Naming dialog: "New group" / "Rename group", "group name", Cancel, OK / Rename, "Type a name." | Name sheet, same words | done: `GroupSheet` `NameSheet`; `test/ui/space-sheets.test.tsx` ("Rename uses the name sheet: an empty name is refused with 'Type a name.'") |
| Drag space onto header (same machine; family moves; lands last) | Arrange (phone-only); the space sheet's Move to group | done: `Arrange.tsx` drop, `MoveToGroupSheet` (writes the family's root, "a worktree moves with its family"); `test/ui/arrange.test.tsx`, `test/ui/space-sheets.test.tsx` ("a worktree moves with its family") |
| Drag agent onto header (tab moves to the group's space for its folder; one is made if missing) | Agent sheet "Move to another space…" lists the group's spaces; "a new space in group work" last | blocked on provider: tab move needs a `move-tab` host action no host lists; `AgentSheet` has no "Move to another space…" |
| Collapse per window | Fold per phone | done: `GroupHeader` `toggleFold`, kept in the `spaces.folds` pref; `test/ui/spaces.test.tsx` ("the fold is kept on the phone") |
| Minimize shared across windows | Shown from the computer; phone-only "Minimize" / "Restore" on this phone to change it | done: computer-minimized groups and spaces show in "+N more" (`model/tree.ts`), Minimize/Restore act on the phone only (`GroupSheet`, `SpaceSheet`); `test/ui/phone-marks.test.tsx` ("a space the computer minimized shows no phone mark") |

Paths are relative to `mobile-web/app/` unless noted (host tests under `mobile-web/host/`). Tests: `test/ui/prs.test.tsx` (P), `test/ui/space.test.tsx` (S), `test/ui/space-sheets.test.tsx` (SS), `test/ui/agent-sheet-peek.test.tsx` (AP), `test/ui/inbox-extra.test.tsx` (IE), `test/ui/status-mark.test.tsx` (SM), `host/test/push/commands.test.ts` (HC).

### 7.8 pull-requests

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Panel header "Pull requests", caret, open count when collapsed; tooltips | Tab title and subtitle "N open · checked Ns ago"; no fold | done: `src/ui/screens/Prs.tsx` (`prs-sub`), `src/model/prs.ts` subtitle; P "shows the subtitle, repos…" |
| "Loading…", "No pull requests", "No watched repos" | Same texts | done: `Prs.tsx`, `model/prs.ts`; P "says Loading… until…", "shows 'No pull requests'…" |
| Global error line `⚠ …` (gh not found, rate limit, gh's first error line) | Yellow banner, same wording | done: `Prs.tsx` `.pr-banner` ("⚠ " + `errorLine`); P "shows a document-level error as a yellow banner" |
| Per-repo error line; repo keeps previous PRs | Banner under repo heading; rows dimmed | done: `Prs.tsx` `Repo`; P "shows a repo's error under its heading with its previous rows dimmed" |
| Internal fault stack trace | "Pull requests could not be shown" with Copy details | dropped: developer aid; the phone shows the short unreadable state + Copy details instead (`Prs.tsx`; P "shows an unreadable document…") |
| Polling pauses when hidden, backs off | Subtitle "checked Ns ago"; "your computer is not polling" when stale (>15 min) | done: `model/prs.ts` `STALE_MS`; P "says the computer is not polling…" |
| Repo heading: name (slug when ambiguous), rule, open count or `⚠`, click → pulls page | Same; tap → pulls page | done: `Prs.tsx` `Repo`, `model/prs.ts`; P "opens the PR sheet on a tap and a repo's pulls page from its heading" (the horizontal rule is not drawn; cosmetic) |
| Order: open newest first, then merged within `merged_hours` | Same | done: `model/prs.ts` `buildPrsModel` sort; P "lists merged PRs dimmed after the open ones, and Show merged: off hides them" (no `merged_hours` filter on the phone: shows whatever the doc holds) |
| Row: `#N`, `◌` drafts, branch (falls back to title), dim for draft / merged | Row: number, title, branch, draft mark, dimming | done: `Prs.tsx` `Row` (`label`, `.dim`); P "shows the subtitle, repos, rows and glyphs…". Note: separate "draft tag" is the `◌` in the label; no branch→title fallback needed (title always shown) |
| Row glyphs in order: conflict, review, human threads, bot threads, queued, merged, CI | Same glyphs, order, colors | done: `model/prs.ts` `rowGlyphs`, `sheets/PrSheet.tsx` `Glyph`; P "…glyphs in the desktop's order" |
| Checks toggle `▸ / ▾` only when the PR has checks | Chevron | done: `Prs.tsx` `chev-btn`; P "unfolds failing and running checks…" |
| Expanded checks: failing then running, glyph + name, click → run; summary → checks page | Same under the row | done: `Prs.tsx` `pr-checks`, `model/prs.ts` `prChecks`; P "unfolds failing and running checks and the summary" |
| Click row → PR URL | Tap → PR sheet; Open PR primary | done: `Prs.tsx` `show()`, `PrSheet.tsx` "Open PR"; P "opens the PR sheet on a tap" + "offers Open PR, Checks, Threads…" |
| Hover card: state mark, title with ticket links | Sheet block 1 | done: `PrSheet.tsx` `pr-dot` + `titleWords`; P "shows state, title, meta line…" (ticket links need a `ticketBase`; `buildPrSheet` is not passed one from the sheet, so ticket words render as plain text, not links: partial) |
| `#N` link, state pill, author, "+A −D · N files", age | Block 2 | done: `PrSheet.tsx` `pr-meta`; P "shows state, title, meta line, description…" |
| AGENTS: status mark, label, space; click focuses | Block 7 | done: `PrSheet.tsx` `pr-where`; P "lists the agents on the PR's branch…" |
| Spaces on the branch when no agent; click selects | Block 7 | done: `PrSheet.tsx`; P "falls back to the spaces on the branch…" |
| "Create workspace" + branch + plus | Block 7 | gap: `PrSheet.tsx:123` is a comment only ("arrives with New worktree"); New worktree sheet exists but is not offered from the PR sheet |
| Toast "No space for this repo" / "Open a space in a X checkout first." | Inline in block 7 | done: `PrSheet.tsx` `.pr-note`; P "falls back to the spaces on the branch, then to 'No space for this repo'" |
| Status line: check counts | Block 4 summary | done: `PrSheet.tsx` `pr-line`, `model/prs.ts` `buildPrSheet` summary; P "shows state, title, meta line, description, checks…" |
| Review word: "Approved" / "Changes" (+ who) / "Review" | Block 5 | done: `PrSheet.tsx` `pr-review`; P same test |
| "Conflicts" | Block 5 | done: `PrSheet.tsx` `pr-glyph conflict`; P same test |
| Reviewer chips: glyph, login, count; bots grouped as "bot" | Block 6 | done: `PrSheet.tsx` `pr-chips` (login + count; no per-chip glyph); P "opens from a reviewer chip…" |
| Fallback "N thread(s)", "N bot" | Block 6 | done: `PrSheet.tsx` `threadsFallback`; P "without per-thread data shows 'N threads' and 'N bot'" |
| Description excerpt (280 chars, 5 lines) | Block 3 | done: `PrSheet.tsx` `pr-desc`, `DESCRIPTION_CHARS`; P "shows state, title, meta line, description…" |
| Merged PR: listing facts only | Same | done: `PrSheet.tsx` `!v.merged` guards; P "a merged PR shows state, title and the meta line only" |
| Side popup CHECKS: counts, up to 8 with failed / running, "Running…", "Nothing failing", "N more" | Block 4 | done: `PrSheet.tsx`, `model/prs.ts` `SHEET_MAX`; P "shows state, title, meta line, description, checks…" |
| Side popup threads: login or BOTS, "N unresolved", up to 8, author, file tail, replies, age, 320-char bubble, click → comment; "N more" | Block 6 newest; reviewer's threads sheet all 8 | done: `sheets/ThreadsSheet.tsx`, `model/prs.ts` `reviewerThreads`; P "lists bots together and shows 'N more' past 8 threads" |
| Stored but not drawn on the desktop (per-reviewer state, requested reviewers, `comment`) | Not drawn either | done: nothing renders them (`model/prs.ts` reads none); P (absence, no dedicated test) |
| Colors per token | `--pr-*` tokens | done: `src/ui/styles/prs.css` `.pr-glyph.<color>`; P "…glyphs in the desktop's order" (colors by class name) |
| *(amendment)* Pull to refresh re-reads the doc only | Pull down / ⋯ › Refresh calls `readPrDoc`; never polls GitHub | done: `Prs.tsx` `reread`; P "re-reads the document on Refresh (never polls GitHub)" |
| *(amendment)* PR push notifications | none | dropped: brief decision (PR pushes out) |
| *(amendment)* Diff / Changes view from a PR | none | dropped: brief decision (deferred) |

### 7.9 tab-status (bottom tab bar)

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Tab position number | Space screen tab heading; space sheet Tabs block | done: `src/ui/screens/Space.tsx` `sp-num`, `sheets/TabSheet.tsx` "N · name"; S "one block per tab: number, name, flags…" (space sheet Tabs block: see 7.2) |
| Program icon; review glyph in its place during a review | Program icon on terminal rows; review icon and count on heading | gap: terminal rows (`Space.tsx` `TerminalRow`) draw a status mark and label, no program icon; the heading shows the review count `left/total` as text, no review icon |
| Agent status mark and color, 2 px status line | Status mark on each terminal row; heading takes the most urgent | gap: row marks are done (`Space.tsx` `StatusMark`; S), but the tab heading carries no status mark or color |
| Tab name (hand name, else live title, else program / "Terminal") | Tab heading; agent row name | gap: heading is `tab.name \|\| "Tab N"` (`Space.tsx`); no fall back to the live title or program |
| `(N)` panes when some minimized; "H of N panes hidden" | Heading "2 of 3 panes hidden"; hidden panes listed, dimmed | done: `Space.tsx` `sp-flag`, `sp-dim`; S "one block per tab: …hidden panes dimmed but listed" |
| Review progress and tooltips | Heading and review row | done: `Space.tsx` `sp-review` (`left/total`); S (review row: 7.6). Tooltip sentence not on the heading |
| Notify bell and tooltip | Bell on the tab heading | done: `Space.tsx` `sp-bell` (aria-label "watching a command"); S "one block per tab…" (asserts `.sp-bell`) |
| Inactive dimming, selected pill | Dropped; computer's active tab marked "shown on mbp" dot | gap: the dropped part is fine, but no "shown on <machine>" dot is rendered (`TabInfo.focusedTerminal` exists in `core/layout.ts`; nothing in `Space.tsx` reads it) |
| Fallback spinner / dot for tabs without an agent | Status mark "plain" (`›_`) | done: `ui/components.tsx` `StatusMark` plain, used by `Space.tsx` `TerminalRow`; SM |
| "Show sidebar" button | Dropped | dropped: the sidebar is a tab |
| Zoom mark and tooltip | Heading "zoomed"; tab sheet | done: `Space.tsx` `sp-flag zoomed`, `TabSheet.tsx` "pane zoomed" / "group zoomed"; SS "number, name, panes, zoom and minimized names" |
| `+` → new-menu ("Start an agent", "New space") | `+` in the tab bar; `+` on a space | done: `components.tsx` TabBar `plus` → `sheets/NewSheet.tsx`; `Space.tsx` header `+`; S "the header + opens New agent prefilled" |
| Window buttons | Dropped | dropped: window chrome |
| Click, double-click rename, drag reorder, middle-click close, wheel switch | Tap opens; tab sheet: Rename, Close. Reorder dropped | blocked on provider: Rename and Close are hidden (`TabSheet.tsx` comment); the host serves no `rename` / `close` action (snapshot.actions lists only new-space, agent, fork, resume, watch). Tap-to-open is done (`Space.tsx`; S). Reorder dropped (see 7.3) |
| Tab menu: Rename, New tab, Close | Tab sheet | blocked on provider: Rename, Close need host `rename` / `close` actions. New tab is done: `TabSheet.tsx` "New tab here"; SS (tab sheet tests) |
| Hover preview: name, "N panes", zoom words, split skeleton, per-pane icon/status/name, focused border, hidden-by-zoom dimming, "empty", "minimized: a, b" | Tab sheet words; Space screen lists panes with icon, status, name, focused mark; skeleton dropped | gap: tab sheet has "N panes", "pane/group zoomed", "minimized: …" (`TabSheet.tsx`; SS) but the Space screen shows no program icon and no focused-pane mark, and "empty" reads "No terminals" (word differs). Split skeleton itself: dropped (geometry not actionable on a phone) |
| Remembers which side panel was open per space | Dropped | dropped: files / changes panels are not on the phone (diff view deferred) |

### 7.10 auto-rename

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| The tab's automatic name | Phone shows the names the computer gave | done: `Space.tsx` `tab.name`; S "one block per tab: number, name…" |
| A hand-renamed tab opts out | Tab sheet: "Let Herdr name this tab again" | blocked on provider: needs a host `auto-rename-reset` (or `rename`) action; hidden in `TabSheet.tsx` (comment), never in `snapshot.actions` |
| Reset toasts ("Tab re-adopted", "Reset did not take", "Nothing to reset" ×3) | Same texts after that action | blocked on provider: no reset action to toast about; add with the host route |

### 7.11 notify

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Toggle on the focused terminal (`ctrl-b m`) | Agent sheet and Terminal header: "Notify when its command finishes" / "Stop watching" | done: `sheets/AgentSheet.tsx` `useWatching` + menu item, `screens/Terminal.tsx` `watchbtn`; AP "Notify when its command finishes asks the host and toasts; Stop watching undoes it", "the Terminal header bell follows the host's watches and toggles" |
| Toasts: "Watching t: …", "Stopped watching t.", "Only terminals on this computer can be watched.", "Focus a terminal to watch.", error | Same toasts; action absent on other machines | done: `AgentSheet.tsx` `toggle` (first two + error toast via `host-call`); AP same test. The other two never occur (action absent: AP "is absent without a host, and for a terminal on another machine") |
| Notification: title "space\|tab", body "cmd finished (exit N)" / "finished (exit N)", level; click focuses | Push "Command finished" with same title/body; tap opens terminal; non-zero exit also an Inbox row | done: host `src/push/commands.ts` (`titleFor`, `body`, url `/#/t/<m>/<addr>`) HC "pushes the space\|tab title, the command and the exit code, and opens the terminal"; phone Inbox row `src/ui/inbox-extra.ts` + `screens/Agents.tsx` (exit≠0 → Needs you, 0 → Done); IE "a non-zero exit is a Needs-you row; zero is Done…"; Settings switch "Command finished" (`screens/Settings.tsx`) |
| OS notification on the computer | Unchanged; push in addition | done: nothing on the phone or host suppresses it; host waits while someone uses the computer (`commands.ts` `atComputer`); HC "waits while someone uses the computer, then pushes" |
| Bell on tab and space | Bells (7.1, 7.9) | done: tab bell `Space.tsx` `sp-bell` (S); space-level bell/pill: see 7.1 (agent sheet line "Watching a command: you'll be notified when it finishes", `AgentSheet.tsx`; AP) |
| Watch dropped silently when the terminal ends | Bell disappears | done: bell is derived from `herdr.watch` label / host `watches` (`AgentSheet.tsx` `useWatching`, `Space.tsx` `isWatched`), so it goes with the terminal; no dedicated test (HC "ignores…" covers host cleanup only) |

Paths below are relative to `herdr-app-phone/mobile-web/app/` (`src/…` code, `test/…` tests); host files are `mobile-web/host/src/data/…`.

### 7.12 resume

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Title "Resume"; status "loading…", fr's error, "N sessions" / "N sessions, top M" | Search → Past chats; the hint line under results | done: segment "Past chats · N", "loading…", per-machine hint/error lines, `src/ui/screens/Search.tsx`; `test/ui/past-chats.test.tsx` ("a 503 fr…", "machine without fr") |
| Account chips ("all accounts" + each) | Chips | done: "all accounts" chips (shown when >1 account), `Search.tsx` PastChatsView; `test/ui/past-chats.test.tsx` |
| Agent chips ("all agents" + each, in agent colors) | Chips, same colors | done: `Search.tsx` (`AGENT_COLORS` from `src/ui/theme.ts`); `test/ui/past-chats.test.tsx` ("agent chips come from the results") |
| Search placeholder with keywords | Hint line; the keywords work | done: "Search words: agent: dir: date: account: -term" (`FR_KEYWORDS`), `Search.tsx`; `test/ui/past-chats.test.tsx` |
| Row: agent icon or color bar and name, account, title / "(untitled)", short folder, age, "● open" or "N msg" | Result row, all fields (plus machine chip, D16) | done: `ChatResult` in `Search.tsx` (agent bar, name, account, title, short folder, age, "● open"/"N msg"); `test/ui/past-chats.test.tsx` ("● open is matched per machine") |
| Preview: title, agent, account, full path, date and time; turns "you" / agent, markdown, highlights, "..."; "Loading…", "No conversation text." | Chat preview screen | done: `src/ui/screens/Chat.tsx` (header, `you` turns, `<mark>` highlights, "...", "loading…", "No conversation text."); `test/ui/past-chats.test.tsx` ("shows the header… words marked and 'you' bubbles"). Turns are plain text, not markdown-rendered |
| "Nothing matches." | Same | done: `Search.tsx`; `test/ui/past-chats.test.tsx` ("Nothing matches. when every asked machine is empty") |
| Keys and footer hints | **Dropped** (keyboard); chips and taps do the same | dropped: keyboard only |
| Enter: focus a running session, else new space with fr's resume command; toast "fr has no resume command for X" | Resume button, same behaviour and error | done: running chat links to its terminal (`Search.tsx`), Resume in `src/ui/screens/Chat.tsx` / `src/ui/sheets/ResumeSheet.tsx` → `POST /api/actions/resume`; host error "fr has no resume command for X" (`host/src/data/actions/resume.ts`) shown as toast; `test/ui/past-chats.test.tsx` ("Resume on…" sends folder) |

### 7.13 term-menu

| Menu item | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Pane: Rename | Agent sheet (hidden unless the host offers it) | blocked on provider: no host `rename` action (never in `snapshot.actions`); `AgentSheet.tsx` offers no Rename |
| Pane: Split right, Split down | **Dropped**: pane geometry is not shown or edited on the phone | dropped: pane geometry |
| Pane: Zoom | **Dropped**: same; a zoomed tab is still marked | dropped: pane geometry (the tab sheet still says "pane zoomed", `src/ui/sheets/TabSheet.tsx`) |
| Pane: Send right-clicks to pane / Use Herdr right-click menu | **Dropped**: no right click on a phone | dropped: no right click |
| Pane: Fork chat, Fork chat → split | Agent sheet → fork sheet, **tab only** (no split choice) | done: "Fork chat" in `src/ui/sheets/AgentSheet.tsx` → `src/ui/sheets/ForkSheet.tsx` (tab only); `test/ui/fork-sheet.test.tsx`. "Fork chat → split": dropped (D1, forks are tab-only) |
| Pane: Move to X | Agent sheet (hidden unless the host offers it) | blocked on provider: no host `move-tab` action; `AgentSheet.tsx` offers no Move |
| Pane: Copy terminal id, toast "Copied id" | Agent sheet | done: "Copy terminal id" in `AgentSheet.tsx`; `test/ui/agent-sheet.test.tsx`. Toast reads "Copied", not "Copied id" |
| Pane: Send back to parent | Agent sheet (hidden unless the host offers it) | blocked on provider: no host send-back action; not drawn |
| Pane: Close pane | Agent sheet | done: "Close pane…" confirm → core `terminal.kill`, `AgentSheet.tsx`; `test/ui/agent-sheet.test.tsx` |
| Tab: Rename, New tab, Close | Tab sheet | New tab: done (`src/ui/sheets/TabSheet.tsx` "New tab here"; `test/ui/space-sheets.test.tsx`). Rename, Close: blocked on provider (no host `rename` / `close` action; `TabSheet.tsx` comment) |
| Space: Rename, Minimize / Restore, Move to group ›, New worktree, Open worktree, Remove worktree, Close | Space sheet | Minimize/Restore and Move to group: done, phone-only (`src/ui/sheets/SpaceSheet.tsx`, `MoveToGroupSheet`; `test/ui/space-sheets.test.tsx`). New worktree, Open worktree: done (`SpaceSheet.tsx` → `NewWorktreeSheet.tsx`, `OpenWorktreeSheet.tsx`; `test/ui/worktree-sheets.test.tsx`). Rename, Close, Remove worktree: blocked on provider (no host `rename`, `close`, `worktree-remove` action) |
| Group: New group, Rename, Minimize / Restore, Delete | Group sheet (phone-only overrides) | done: `src/ui/sheets/GroupSheet.tsx`; `test/ui/arrange.test.tsx` |
| Group-pick: groups, Ungrouped, New group… | Space sheet → list | done: `MoveToGroupSheet` in `SpaceSheet.tsx`; `test/ui/space-sheets.test.tsx` |
| Global: New space | `+` | done: tab bar `+` → `src/ui/sheets/NewSheet.tsx` "New space"; `test/ui/new-space.test.tsx` |
| Global: Keybinds | **Dropped** | dropped: keyboard |
| Global: Theme: graphite / ink / moss / atom one dark | **Dropped**: one theme, ofirkai | dropped: one theme (decision 6) |
| Key hints at each item's right | **Dropped** | dropped: keyboard |

### 7.14 sidebar-header, sidebar-footer

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Logo and "Herdr" / "Herdr 2" (app home suffix) | About sheet: app name; Machines card shows the home's suffix when the computer runs more than one | gap: About sheet shows "Herdr" (`src/ui/info.tsx`); no app-home suffix anywhere on Machines (and no host field for it) |
| `+` "New space…" | Tab bar `+` | done: `src/ui/components.tsx` `+` → `NewSheet.tsx`; `test/ui/new-space.test.tsx` |
| Search (picker) | Search tab | done: `src/ui/screens/Search.tsx`; `test/ui/past-chats.test.tsx` |
| Help "Keybinds" | **Dropped** | dropped: keyboard |
| "Open another Herdr window on these terminals" | **Dropped**: desktop windowing | dropped: desktop windowing |
| Toggle sidebar / rail | **Dropped** | dropped: desktop layout |
| Settings gear, update-ready dot | Gear → Settings; About sheet "Update" for the phone app; the computer app's update dot on the paired machine's card as "Update ready on mbp" | Gear + phone app update: done (`src/ui/screens/Machines.tsx` gear → `Settings.tsx`; `src/ui/info.tsx` Update; `test/ui/info.test.tsx`). Computer's "Update ready on X" mark: gap (no such text in `Machines.tsx`/`MachineSheet.tsx`, no host field) |
| Machine of the active space ("This computer" / name) | Machine headers; machine chip | done: machine headers in `src/ui/screens/Spaces.tsx`, chip in header; `test/ui/machine-chip.test.tsx` |
| "N agents · N blocked", dot pink when any blocked | Spaces subtitle; Inbox badge; per machine on Machines | done: Machines counts `Machines.tsx` + `MachineSheet.tsx`, Spaces machine header "N blocked" (`Spaces.tsx`), Inbox badge (`components.tsx` TabBar); `test/ui/machines.test.tsx` ("shows spaces, agents and blocked") |
| `+` "Add machine" | Machines → Add; `+` sheet | done: `NewSheet.tsx` "Add a machine", `src/ui/screens/AddMachine.tsx`; `test/ui/new-space.test.tsx` (sheet entries) |
| Palette button and its key | **Dropped** | dropped: keyboard |

### 7.15 new-space

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Title "New space", close | Flow top bar | done: `src/ui/screens/NewSpace.tsx`; `test/ui/new-space.test.tsx` |
| Machine chips, tooltips, dimmed when not connected (opens Settings → Machines), `+` add machine | Step 2 chips; disconnected → Machines; Add a machine in the `+` sheet | done: chips, dimmed + "X is not connected. Open Machines" link, `NewSpace.tsx`; Add machine in `NewSheet.tsx`; `test/ui/new-space.test.tsx` |
| Tiles: icon, name, "default" tag; order; tooltips ("Runs `line`…", "Starts X (`run`)", "A plain shell…") | Step 1 tiles; the tooltip text as the hint line for the chosen tile | done: tiles with name + tag, `tile.tip` hint (`NewSpace.tsx`); `test/ui/new-space.test.tsx`. No tile icon (names only) |
| First message box, placeholder, enabled / disabled reasons | Step 1 | done: textarea with disabled reasons for Terminal / AI (`NewSpace.tsx`); `test/ui/new-space.test.tsx` |
| "Where?" / "Where on X?"; search placeholder and tooltip | Step 2 | done: step titles and search field, `NewSpace.tsx`; `test/ui/new-space.test.tsx`. Placeholder is the phone's own wording, no tooltip |
| "Browse…" (system folder picker) | **Dropped**: type or paste a path ("use this folder") | dropped: the computer's folder picker cannot show on a phone |
| Project cards: name, branch, path, tags (here, open, not opened yet, use this folder, chosen), "Start ▸", tooltips | Step 2 cards; "chosen" not needed without Browse | done: cards with name, branch, path, tags, "Start ▸" (`NewSpace.tsx`); `test/ui/new-space.test.tsx`. No tooltips |
| Card order and search rules | Same | done: `rank` from `@herdr/agent-model/new-space.js` in `NewSpace.tsx`; `test/ui/new-space.test.tsx` |
| Empty states and status notes (three + three) | Same texts, minus "Choose a folder…" | done in part: "Loading your projects…", "Nothing found. Paste a folder's full path.", "ez is not installed here: showing open and recent spaces." (`NewSpace.tsx`); `test/ui/new-space.test.tsx`. The desktop's exact wording is not reproduced for every one of the six |
| "Work on a new branch" switch and tooltip | Step 3 | done: switch + explanation sentence, `Step3` in `NewSpace.tsx`; `test/ui/new-space.test.tsx` |
| Branch field, placeholder, prefill, "from X" | Step 3 | done: `suggestBranch` prefill, "from X", `NewSpace.tsx`; `test/ui/new-space.test.tsx` |
| "Or continue one:" chips with marks and tooltips | Step 3 chips; the tooltip sentence appears under the field when a chip is chosen | Chips and marks ("open", "has a folder", "on origin"): done (`NewSpace.tsx`). Tooltip sentence under the field: gap (not rendered; label "Open branch in a space" only) |
| Validation messages (7) | Same | done: `branchError` shown under the field, `NewSpace.tsx`; `test/ui/new-space.test.tsx` |
| More options: name, tab name, "Open in the background" with tooltips | Step 3: name and tab name; no background switch (D1) | Name, tab name: done (`NewSpace.tsx` "More options"; `test/ui/new-space.test.tsx`). "Open in the background": dropped (D1: no background/foreground choice; adoption never changes the desktop's selection) |
| Footer links "Resume a past chat…", "Open an existing worktree…" | Step 1 link; `+` sheet and space sheet | Resume link on step 1: done (`NewSpace.tsx`). "Open an existing worktree…": done in `NewSheet.tsx` and `SpaceSheet.tsx` (`test/ui/worktree-sheets.test.tsx`), not on step 1 |
| Button labels and busy texts | Same | done: "Create space" / "Open branch in a space" / "Create branch and space", "Creating…", "Starting the branch…", "Adding the project…", "Making the branch…" (`NewSpace.tsx`); `test/ui/new-space.test.tsx` |
| Error bar (6 messages) | Same | done: the host's error text in `role=alert` (`NewSpace.tsx`); `test/ui/new-space.test.tsx` |
| Toast "Creating X" / "Its space opens when the worktree is ready." | Same toast; then the creating row | done: toast + `focusCreating` (`NewSpace.tsx`, `src/ui/rows/CreatingRow.tsx`); `test/ui/new-space.test.tsx` |
| Keys (Enter, arrows, Tab, ⌘O, ⌘B) | **Dropped** | dropped: keyboard |

### 7.16 fork

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| "Fork chat" (tab named "parent ⑂") and "Fork chat → split" | Fork sheet: tab only, with the name it will get | done: "Fork chat" tab with name preview `forkName` ("mobile design spec ⑂"), `src/ui/sheets/ForkSheet.tsx`; `test/ui/fork-sheet.test.tsx`. "Fork chat → split": dropped (D1, forks are tab-only) |
| `/fork-msg <message>` | First message field in the fork sheet | done: textarea "First message for the fork" → `message`, `ForkSheet.tsx`; `test/ui/fork-sheet.test.tsx` |
| Toasts: "No Claude chat to fork here", "No session in …", "The fork did not start within 30 s: its message was not sent", "Not a Claude transcript: …", command errors | Same toasts | Three of five: done (host `host/src/data/actions/fork.ts` raises "No Claude chat to fork here", "No session in …", timeout; `ForkSheet.tsx` toasts them, 504 adds "Open the new tab"; `test/ui/fork-sheet.test.tsx`). "Not a Claude transcript: …": gap (no such message in the host or the app) |
| `herdr-fork` messages printed in the chat | Seen in the terminal as on the desktop | done: printed by the forked terminal itself; the phone renders every terminal (`src/ui/screens/Terminal.tsx`); no phone code needed, no dedicated test |
| Lineage blocks in the agent card | Agent sheet blocks 5 and 6 | done: "⑂ Forked from" and "⑂ N forks", up to 8, "+N more", running dots, `AgentSheet.tsx`; `test/ui/agent-sheet-peek.test.tsx` |
| `fork.open` on a lineage link | Tap, with a confirm before resuming | done: running link opens its terminal; otherwise `ResumeSheet` "Open this chat again?" (`AgentSheet.tsx` `tapLink`); `test/ui/agent-sheet-peek.test.tsx` |
| `ctrl-b f`, `ctrl-b shift-f` | **Dropped** | dropped: keyboard |

### 7.17 ez-worktree

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| New: title, explanation (ez / git), field, busy "working…", errors | New worktree sheet | done: `src/ui/sheets/NewWorktreeSheet.tsx` (title "New worktree of X", `EZ_TEXT`/`GIT_TEXT`, "Creating…", host errors); `test/ui/worktree-sheets.test.tsx`. Busy text is "Creating…", not "working…" |
| Open: title with count, filter, rows (branch / "detached", "main checkout", "open" or age, path), empty and not-a-repo texts | Open worktree sheet | done: `src/ui/sheets/OpenWorktreeSheet.tsx`; `test/ui/worktree-sheets.test.tsx` (detached, not-a-repo, filter) |
| Remove: title, sentence, two warnings, five blocking messages | Remove confirm sheet (hidden unless the host offers it) | blocked on provider: no host `worktree-remove` action or route. The sheet and its checks exist (`src/ui/sheets/RemoveWorktreeSheet.tsx`) but have no backend; hidden, `test/ui/worktree-sheets.test.tsx` ("Remove worktree does not [appear]") |
| Footers with key hints | **Dropped** | dropped: keyboard |
| Background-create toast | Same | done: "Creating X · Its space opens when the worktree is ready." (`followAnswer` in `NewWorktreeSheet.tsx`); `test/ui/worktree-sheets.test.tsx` |

### 7.18 Small mods

| Mod | What it shows | Phone surface (after D1 amendments) | Status |
|---|---|---|---|
| new-tab | Nothing; opens a tab beside the current one, in the agent's worktree | "New tab here" in the tab sheet; "New agent" on a space | done: `TabSheet.tsx` (`startAgent`, fresh `herdr.tab`), `SpaceSheet.tsx`; `test/ui/space-sheets.test.tsx` |
| popup: pick, pick-repo, new, note | ez's pickers in a floating terminal | New space step 2 (projects), worktree sheets; `note` dropped | pick, pick-repo, new: done (`NewSpace.tsx`, `NewWorktreeSheet.tsx`; `test/ui/new-space.test.tsx`). `note` (ez session note): dropped (editor session; ez notes out of scope) |
| popup: explain | Raw terminal facts | Agent sheet → More → "Details": key / value list with Copy all | done: `recordFields` + Details step in `AgentSheet.tsx`; `test/ui/agent-sheet.test.tsx` |
| popup: read, scrollback | Save or open the screen and history | Terminal scrolls its own 5000 lines; "Copy last reply" in the agent sheet; `$EDITOR` dropped | Scrollback and Copy last reply: done (`src/ui/xterm-view.ts` `scrollback: 5000`; `AgentSheet.tsx`; `test/ui/agent-sheet-peek.test.tsx`). Opening history in `$EDITOR`: dropped (keyboard tool) |
| popup: reload | Re-apply dotfiles, toast | **Dropped** | dropped: maintenance of the computer's config |
| extrakto | Tokens (word, path, URL, quote, line) from the tab's terminals; insert, copy, open | Long-press terminal text → sheet of URLs, paths and words: Open, Copy, Paste | done: `src/model/extract.ts` + `src/ui/sheets/TextSheet.tsx` opened from `Terminal.tsx`; `test/ui/text-sheet.test.tsx`, `test/model/extract.test.ts`. Reads the visible screen of this terminal only, not "quote"/"line" tokens or the tab's other terminals |
| navigator | Jump list: spaces, agents, zoxide and root folders, marks, "previous" | Search → Open now with the same subtitles; folders in New space step 2; marks and "previous" dropped | Spaces, agents (and tabs, terminals, web panes): done (`src/model/open-search.ts`, `Search.tsx`; `test/model/open-search.test.ts`). Folders: done (`NewSpace.tsx`). Marks, "previous": dropped (keyboard-driven list) |
| history | Nothing; last tab / last space jumps | **Dropped** | dropped: keyboard; Back returns to the previous screen |
| copy-mode | Vim selection over terminal text, status popup | **Dropped** | dropped: keyboard; the phone selects natively |
| easymotion | Keycaps on every target | **Dropped** | dropped: keyboard |
| nvim-aware | Nothing; routes keys | **Dropped** (hidden panes are listed) | dropped: keyboard |
| sizes | Toasts "App N% · terminal Npx" | **Dropped**; terminal text size: pinch on the Terminal screen, kept per phone | Toasts: dropped (keyboard). Pinch text size: gap (`src/ui/xterm-view.ts` fixes `fontSize: 13`; no pinch or stored size) |
| keybinds | The full key map | **Dropped** | dropped: keyboard |
| group-name | Naming dialog | Name sheet | done: `src/ui/sheets/GroupSheet.tsx`; `test/ui/arrange.test.tsx` |

### 7.19 What the phone has that the desktop does not

| Desktop information | Phone surface (after D1 amendments) | Status |
|---|---|---|
| Inbox ordering and unseen "done"; pins; quick replies; push; phone-only layout; machine pairing and connection states | All existing, all kept | done: Inbox + pins (`src/ui/screens/Agents.tsx`; `test/ui/agents.test.tsx`, `test/ui/inbox-gestures.test.tsx`), quick replies (`AgentSheet.tsx` `QUICK_REPLIES`; `test/ui/agent-sheet.test.tsx`), push (`src/ui/screens/Settings.tsx`; `test/host/push.test.ts`), phone-only layout (`src/layout-overrides/`; `test/model/overrides-store.test.ts`), pairing and connection states (`src/ui/screens/Machines.tsx`; `test/ui/machines.test.tsx`) |



## Summary

| Status | Rows |
|---|---|
| done | 169 |
| done (demo) | 0 |
| dropped | 38 |
| blocked on provider | 15 |
| gap | 18 |
| **Total** | 240 |

## Gap rows

1. **7.1** Space name (weight and color by main / worktree, active): main/worktree weight is done (`styles/tree.css` `.tcard.wt .sname`), but `SpaceNode.active` is never set by `model/tree.ts`, so `.tcard.active` (border and title color) never applies. See the active-space row below
2. **7.1** CI running pulse: `.tok.pulse` in `styles/tree.css` animates with no `prefers-reduced-motion` guard (the PR screen's `.pr-glyph.pulse` has one); header glyph should be static under reduced motion
3. **7.1** `+` (new agent / new tab) and its tooltip: the header `+` does `navigate({name:"new"})` with no machine or space (`SpaceHeader`), so it is not prefilled; the space sheet's "New agent" and the Space screen `+` are prefilled (`newAgentHref`; `test/ui/space-sheets.test.tsx`). No "New tab" label rule in the header
4. **7.2** "Agents · N" list while folded: dot, name, detail, age, focused highlight, "+N more": list, dot, name, detail, age and "+N more" render (`SpaceSheet` Agents block; `test/ui/space-sheets.test.tsx` "folded: the agents are listed, up to 6, then +N more"), but there is no focused highlight (see the 7.3 focused-row gap)
5. **7.2** "Tabs · N": number, program icon, name, other programs, folder, active highlight, "+N more"; click selects: `SpaceSheet` lists only tabs without an agent (`tabsPlain` filter), with number, name, other programs, folder, "+N more", but no program icon and no active highlight (the doc has no active tab, D5). The Space screen lists every tab and its panes (`test/ui/space.test.tsx`)
6. **7.3** Focused row fill / fade, focused title color: `.arow.focused` and `AgentView.focused` exist, but `model/tree.ts` `agentNode` never sets `focused`. The layout already parses each tab's focused pane (`core/layout.ts` `focusedTerminal`), it is just not mapped onto the agent node
7. **7.7** Group header: italic name, `+` ("New space in X"), chevron: name, chevron and phone mark render (`rows/SpaceCard.tsx` `GroupHeader`; `test/ui/spaces.test.tsx`), but the header `+` is labelled "New space in X" and calls `navigate({name:"new-space"})` without `group` or machine. Only the group sheet's "New space in X" carries the group (`sheets/GroupSheet.tsx`; `test/ui/new-space.test.tsx` "opened from a group")
8. **7.8** "Create workspace" + branch + plus: `PrSheet.tsx:123` is a comment only ("arrives with New worktree"); New worktree sheet exists but is not offered from the PR sheet
9. **7.9** Program icon; review glyph in its place during a review: terminal rows (`Space.tsx` `TerminalRow`) draw a status mark and label, no program icon; the heading shows the review count `left/total` as text, no review icon
10. **7.9** Agent status mark and color, 2 px status line: row marks are done (`Space.tsx` `StatusMark`; S), but the tab heading carries no status mark or color
11. **7.9** Tab name (hand name, else live title, else program / "Terminal"): heading is `tab.name \|\| "Tab N"` (`Space.tsx`); no fall back to the live title or program
12. **7.9** Inactive dimming, selected pill: the dropped part is fine, but no "shown on <machine>" dot is rendered (`TabInfo.focusedTerminal` exists in `core/layout.ts`; nothing in `Space.tsx` reads it)
13. **7.9** Hover preview: name, "N panes", zoom words, split skeleton, per-pane icon/status/name, focused border, hidden-by-zoom dimming, "empty", "minimized: a, b": tab sheet has "N panes", "pane/group zoomed", "minimized: …" (`TabSheet.tsx`; SS) but the Space screen shows no program icon and no focused-pane mark, and "empty" reads "No terminals" (word differs). Split skeleton itself: dropped (geometry not actionable on a phone)
14. **7.14** Logo and "Herdr" / "Herdr 2" (app home suffix): About sheet shows "Herdr" (`src/ui/info.tsx`); no app-home suffix anywhere on Machines (and no host field for it)
15. **7.14** Settings gear, update-ready dot: Gear + phone app update: done (`src/ui/screens/Machines.tsx` gear → `Settings.tsx`; `src/ui/info.tsx` Update; `test/ui/info.test.tsx`). Computer's "Update ready on X" mark: gap (no such text in `Machines.tsx`/`MachineSheet.tsx`, no host field)
16. **7.15** "Or continue one:" chips with marks and tooltips: Chips and marks ("open", "has a folder", "on origin"): done (`NewSpace.tsx`). Tooltip sentence under the field: gap (not rendered; label "Open branch in a space" only)
17. **7.16** Toasts: "No Claude chat to fork here", "No session in …", "The fork did not start within 30 s: its message was not sent", "Not a Claude transcript: …", command errors: Three of five: done (host `host/src/data/actions/fork.ts` raises "No Claude chat to fork here", "No session in …", timeout; `ForkSheet.tsx` toasts them, 504 adds "Open the new tab"; `test/ui/fork-sheet.test.tsx`). "Not a Claude transcript: …": gap (no such message in the host or the app)
18. **7.18** Toasts "App N% · terminal Npx": Toasts: dropped (keyboard). Pinch text size: gap (`src/ui/xterm-view.ts` fixes `fontSize: 13`; no pinch or stored size)

## Gap resolution (2026-12-17)

The 18 gap rows above were resolved after the walk. Status per row:

| Row | Resolution | Evidence |
|---|---|---|
| 7.1 Active space | blocked on provider: the desktop's `herdr-app` doc has no active space (design D5 finding) | — |
| 7.1 CI running pulse | done: animates only under `prefers-reduced-motion: no-preference` | `d48ca1d` |
| 7.1 Space header `+` | done: opens New agent prefilled (`newAgentHref`) | `d48ca1d` |
| 7.2 Folded "Agents" list | done: focused line highlighted | `d48ca1d` |
| 7.2 "Tabs" block | done: every tab, program icon, focused mark | `bbf294c` |
| 7.3 Focused agent row fill | done: `agentNode.focused` from the tab's `focusedTerminal` | `d48ca1d` |
| 7.7 Group header `+` | done: new-space with group and machine preset | `d48ca1d` |
| 7.8 PR sheet "Create workspace" | done: `openNewWorktreeSheet` with the branch, when the host offers new-space | `bbf294c` |
| 7.9 Program icon and review glyph | done | `bbf294c` |
| 7.9 Tab heading status | done: status mark and colour | `bbf294c` |
| 7.9 Tab name fallback | done: live title, then program, then "Terminal" | `bbf294c` |
| 7.9 "shown on mbp" dot | blocked on provider: the doc has no active tab | — |
| 7.9 Space screen pane list | done: program icon, focused-pane mark, "empty" wording | `bbf294c` |
| 7.14 "Herdr 2" home suffix | blocked on provider: no machine or app-home name reaches the phone | — |
| 7.14 "Update ready on mbp" | blocked on provider: no update field in the core, host or pairing data | — |
| 7.15 Branch chip sentence | done | `bbf294c` |
| 7.16 "Not a Claude transcript" toast | done | `bbf294c` |
| 7.18 Terminal text size | done: pinch and A−/A+, 8–26 px, remembered per device | `bbf294c` |

Totals after resolution: done 183, dropped 38, blocked on provider 19, gap 0.
