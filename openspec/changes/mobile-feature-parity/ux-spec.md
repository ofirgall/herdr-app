# Herdr phone app: UX design spec

Design only. Nothing in the repository was changed. Mockups: `mockups.html` in this folder (frames are referred to as M01 to M13).

Sources read: the desktop mods in `~/dotfiles/packages/herdr/herdr-app/mods/`, `themes/ofirkai.json`, `layouts/ofir.json`, the three WIP changes (new-space popup, fork chats, sidebar groups), and the current phone app in `mobile-web/app/src/ui/`.

The rule this spec is held to: **the phone conveys the same information as the desktop, not the same look.** Section 7 is the table that proves it, mod by mod.

---

## 1. Information architecture

### 1.1 Tab bar

Five slots, always visible on top-level screens:

| Slot | Screen | Replaces on desktop |
|---|---|---|
| **Inbox** (badge: needs-you count) | Agents by urgency | Nothing on desktop; it is the phone's own view and already exists |
| **Spaces** | The tree | tree-sidebar, sidebar-footer counts |
| **+** (center, accent) | New sheet, then the New space flow | sidebar-header `+`, new-space dialog, new-menu, ez-worktree "New" |
| **Pull requests** | PR list per repo | pull-requests panel |
| **Search** | Open now / Past chats | picker, navigator, resume |

Machines and Settings leave the tab bar. Every top-level header carries a **machine chip** (a dot and "3 machines", or the one machine's name) that opens Machines; Settings stays behind the gear on Machines and on the Inbox header. The chip's dot is green when all machines are connected, orange when any is reconnecting, pink when any is unreachable, so connection state is visible from every tab.

Today's tab bar is Agents, Spaces, Machines, New. The change is: Machines moves behind the chip, and Pull requests and Search are added.

### 1.2 Inbox and Spaces: two orders of one list

Both tabs show the same agents with the same row, the same long-press sheet and the same tap target. They differ only in order:

- **Inbox** answers "who needs me?": flat, across machines, grouped needs-you / working / done / idle, newest first. No hierarchy; each row names its place ("herdr-app › mobile-tree · mbp").
- **Spaces** answers "where is everything?": the computer's tree, with groups, worktrees, tabs without agents, PR state per branch, and creation.

Why keep both instead of one screen with a sort toggle:

1. The inbox is what a phone is opened for most often (a push says an agent is blocked). It must be one tap away and carry a badge. A toggle inside Spaces hides that count.
2. The tree is the only place structure-bound information fits: groups, "+N more", the creating row, review rows, worktree nesting. Flattening it loses that; nesting the inbox loses urgency order.
3. Nothing is built twice: `AgentRow`, the agent sheet and status marks are shared components. Inbox adds no information the tree lacks except order; the tree adds structure.

Inbox stays the landing tab. From an inbox row, "Show in Spaces" (agent sheet) scrolls the tree to that agent and flashes it.

### 1.3 Screens

| Screen | Reached from | New or existing |
|---|---|---|
| Inbox | tab | existing (Agents), extended |
| Spaces (tree) | tab | existing, rebuilt |
| Space (one space: its tabs, terminals, web panes) | tap a space header | new; reuses today's expanded space card |
| Arrange (phone layout) | Spaces `⋯` menu, space sheet, the "Phone layout" pill | new |
| Pull requests | tab | new |
| Search (Open now / Past chats) | tab | new; absorbs today's find box |
| Chat preview (one past chat) | Search result | new |
| New space (3 steps) | `+` | new; replaces NewAgent as the main path |
| New agent in a space | `+` sheet, space `+` | existing NewAgent form, kept |
| Terminal | tap an agent, tab or shell | existing, small additions |
| Web | tap a web pane | existing |
| Machines, Add machine, Pair, Welcome, Settings | machine chip, gear | existing |

Sheets (bottom sheets, long-press or `⋯`): agent, space, pull request, group, machine, "+N more", checks, review threads, fork, worktree new / open / remove, layout changes.

### 1.4 Gesture rules (global)

| Gesture | Meaning |
|---|---|
| Tap a row | Go there: agent → Terminal, space → Space screen, PR → PR sheet, web pane → Web |
| Long-press a row (500 ms, haptic) | Its sheet: what the desktop shows on hover, plus the right-click menu's actions |
| `⋯` at a row's right (only on rows with no other right-side control) | Same sheet, for people who do not long-press |
| Tap a chevron | Fold or unfold. Never navigates |
| Tap a chip inside a row (PR `#N`, subagent count, review `5/8`) | That thing's sheet or target, not the row's |
| Swipe a row left (Inbox only) | Pin / Unpin |
| Swipe a row right (Inbox only) | Mark seen (done → idle), or Mark unread |
| Pull down | Refresh: re-read layout docs, PR doc, ez jobs; on Machines, today's refresh |
| Drag | Only inside Arrange, by the grip handle. Long-press never starts a drag, so sheet and drag cannot collide |
| Swipe a sheet down / tap the scrim | Close |
| Edge-swipe back | Back |

Every sheet opens at a height that fits its content up to 92% of the screen, scrolls inside, and has a grabber. Copyable values (branch, folder, name, terminal id) copy on tap and show a "Copied" toast.

---

## 2. Screens

### 2.1 Spaces (M01, M02)

**Purpose.** The computer's sidebar as a screen: every machine, group, space, worktree, agent, subagent and shell, with status and PR state.

**Header.** Title "Spaces"; under it the sidebar-footer line: "7 agents · 1 blocked" (blocked count in pink, omitted at zero). Right: machine chip, `⋯` (Arrange, Fold all, Unfold all, Show subagents and shells: on/off, Reset to PC layout when there are changes).

**Phone-layout pill.** Shown only when the phone's order, grouping, pins or hidden items differ from the computer's: "Phone layout · Reset". Tap the text for the list of changes; tap Reset for the confirm sheet (section 5.9). No pill, no marks, when nothing differs.

**Rows**, top to bottom (details in section 3):

1. *Pinned on this phone* section, if any pins.
2. Per machine: machine header, then its groups, then Ungrouped, then "+N more groups".
3. Per group: group header, its space cards, then "+N more spaces".
4. Per space: a card with header, agent rows, review rows, nested worktree cards, creating rows.

**States.**

| State | What shows |
|---|---|
| Loading (first connect) | Machine headers with three skeleton cards each; the machine chip's dot is orange |
| No machines | Today's empty state: "No machines yet" / [Pair with your computer] |
| Machine connected, no spaces | Under its header: "No spaces on this machine yet" / [New space there] (the desktop's "New space there" row) |
| Reconnecting | The machine keeps its last rows at 55% opacity under one banner: "**devbox** · reconnecting… showing what it had 40s ago". Actions that write are disabled; reading and folding still work |
| Unreachable / needs login / core too old | The machine folds to its header with the reason ("unreachable · 3h", "needs login", "needs a core update") and **Retry**; its last known rows are available by unfolding, dimmed |
| Several machines | One section per machine in the computer's order: "This computer · mbp" first, then machines reached through it ("devbox · through mbp"), then machines added by hand. Section headers stick while scrolling |
| Remote machine | Same rows. What the desktop cannot do there is also absent here: no agent hover text beyond title and footer, no fork, no notify watch, no worktree auto-move. The sheet says "Not available for agents on devbox" in place of the missing block |
| Offline phone | A single banner above the tree: "No connection. Showing what was last seen at 9:32." |
| App data missing (no `ofir.space-meta`, no PR doc) | The tree still renders from the layout doc: no groups, no PR tokens. No error |

**Gestures.** Tap space header → Space screen. Tap chevron → fold its agents (kept per phone). Tap the header's `+` → New agent in that space. Long-press header → space sheet. Tap agent → Terminal. Long-press agent → agent sheet. Tap group header or its chevron → fold. Long-press group header → group sheet. Tap "+N more" → the hidden list. Pull → refresh.

### 2.2 Space screen

**Purpose.** What selecting a space on the desktop shows: its tabs, in order, with everything in them. It is the only place tabs without an agent are fully listed.

**Layout.** Top bar: back, name (two lines: name; "branch ↑3 ↓1 · mbp"), `⋯` (space sheet). PR strip under it when the branch has one (the same tokens, tap → PR sheet). Then one block per tab, as today's expanded space card: tab number and name (auto-rename's name), a bell when a terminal there is watched, a review count when it has one, "(N)" when panes are minimized, and "zoomed" when the tab is zoomed. Under each tab: a row per terminal (status mark, program, title, status word or "ended", address) and per web pane (globe, label). Split geometry is not drawn; panes are listed in reading order with "2 panes" on the tab line.

**States.** Empty tab: "No terminals". Space closed while open: "This space was closed on mbp" / [Back]. Reconnecting: rows dimmed, banner as in 2.1.

**Gestures.** Tap terminal → Terminal. Tap web pane → Web. Long-press terminal → agent sheet (for a plain shell: the same sheet without the chat blocks). Long-press tab name → tab sheet: Rename, New tab here, Close.

### 2.3 Inbox (M07)

**Purpose.** Who needs you, in order.

**Layout.** Title "Inbox", machine chip, gear. Machine filter chips when there is more than one machine (kept). Sections: Needs you, Working, Done, Idle, each with a count and "N pinned".

**Row.** Status mark · name (the tree's agent name) · line 2: place ("herdr-app › mobile-tree"), program, machine, age · right: running subagent and shell counts, the branch's PR tokens (worst CI or review signal and `#N`), review `5/8`. Needs-you rows add the question in a mono box (the agent's status message, else its terminal title) and the quick replies `y` / `n` / `continue`, which send without leaving the inbox.

**Non-agent rows in Needs you.**

- A failed ez job: "Couldn't create push-retry", the error line, [View log] [Dismiss]. The desktop shows this as a one-time toast; on the phone it stays until dismissed, because a toast is missed when the phone is in a pocket.
- A watched command that finished with a non-zero exit: "herdr-app|3 · just test finished (exit 1)" / [Open] [Dismiss]. Exit 0 goes to Done.

**States.** Empty: today's two empty states. Loading: skeleton rows. Reconnecting: banners as today; rows from that machine dimmed; quick replies disabled.

**Gestures.** Section 1.4. Swipe actions are new; `…` and long-press stay.

### 2.4 Pull requests (M08)

**Purpose.** The pull-requests panel.

**Layout.** Title, subtitle "5 open · checked 40s ago", `⋯` (Refresh now, Show merged: on/off). One block per repo: heading (name, or `owner/name` when two repos share a name; open count, or a yellow warning mark on error; tap → the repo's pulls page). Rows: open PRs newest first, then PRs merged in the last 5 hours (the computer's `merged_hours`), dimmed.

**Row.** `#N` (`◌#N` for a draft), title, branch on line 2, then the glyphs in the desktop's order: conflict, review (approved / changes requested / review required), human threads with count, bot threads with count, queued, merged, CI rollup (pass / fail / running, running pulses). A chevron at the right when the PR has checks: unfolds the failing and running checks, then the summary line "14 passed – 3 skipped +1 more". On the desktop the row shows the branch and the hover shows the title; the phone row has room for both.

**States.** "Loading…" before the first doc. "No pull requests". "No watched repos" / "Open a space in a git repository on your computer." Global error line in yellow with the desktop's wordings ("gh not found: install the GitHub CLI and run `gh auth login`", "GitHub rate limit reached; polling resumes at HH:MM UTC", "GitHub rate limit; retrying in N min"). Per-repo error under its heading; that repo keeps its previous rows, dimmed. The computer does the polling; when the computer's app is closed the subtitle says "checked 3h ago · your computer is not polling".

**Gestures.** Tap row → PR sheet. Tap chevron → checks. Tap a check → its run in the browser. Long-press row → PR sheet (same). Pull → asks the computer to poll now.

### 2.5 Search (M09)

**Purpose.** One box for "find something that is open" and "find a chat from before".

**Layout.** Search field; a two-part switch **Open now · N** / **Past chats · N**; filter chips under it.

- *Open now*: spaces, tabs, terminals and web panes that match (today's find, across machines). Result row: status mark, name, a subtitle as the navigator writes it (space: "branch ~folder @machine N tabs"; agent: "space · tab · title"), and a kind tag (space, agent, tab, web). Tap goes there.
- *Past chats* (fr on the computer): chips "all agents" + one per agent in its color, and "all accounts" + one per account when there is more than one. Row: agent color bar and name, account, title or "(untitled)", short folder, age, and "● open" (green) when a terminal runs that chat, else "N msg". A matching snippet under it when the query has text. The field takes fr's keywords: `agent:` `dir:` `date:` `account:` `-term`; the hint line under the results lists them.

**Chat preview screen.** Title, agent in its color, account, full `~` path, local date and time; the conversation as "you" bubbles and agent turns with the search words highlighted and "..." where fr cut the text. Bottom bar: **Resume** (primary), "Resume on…" (machine and folder, default: the chat's folder on its machine), Copy session id.

**States.** "loading…", "Nothing matches.", "No conversation text.", fr's last error line, "fr is not installed on mbp" with the Past chats side disabled. Past chats search one machine at a time (the machine chip in the header picks it).

**Gestures.** Tap an open chat → its terminal. Tap a past chat → preview. Long-press a past chat → Resume / Resume on… / Copy id.

### 2.6 New space (M10 to M12) and the `+` sheet

`+` opens a short sheet: **New space** (primary), New agent in a space that is open, Resume a past chat, New worktree of…, Open an existing worktree…, Add a machine. Flow details in section 5.1.

### 2.7 Terminal (existing, additions only)

- Header `⋯` opens the agent sheet for the terminal (so Fork, Rename, Notify, Copy id are reachable from inside it).
- The header's second line gains the branch and the PR `#N` when the agent's checkout has one.
- A bell in the header while this terminal is watched; tap toggles "Notify when its command finishes".
- **Tap a URL or path in the output** (extrakto's idea): a long-press on terminal text opens a sheet listing the URLs, paths and words found on the visible screen: Open (URL → Web screen or Safari), Copy, Paste into the prompt. This replaces extrakto's fzf popup with something a thumb can use.
- Quick replies and the key bar stay as they are.

### 2.8 Machines, Settings (existing, additions only)

Machines: each card gains "N spaces · N agents · N blocked" (the sidebar-footer's count per machine). Settings: the Notifications card gains the new kinds (section 5.8) and a "Phone layout" card with "Reset to PC layout" and the number of changes.

---

## 3. The tree in detail

### 3.1 Levels and how each is drawn

| Level | Drawn as | Height | Indent |
|---|---|---|---|
| Machine | Sticky section header: monitor icon "This computer · mbp", or server icon and name ("devbox · through mbp"); right: status counts when folded, `+` (new space there), chevron | 36 | 0 |
| Group | Header: chevron, italic name, "3 spaces" when folded, status counts when folded, `+` | 44 touch, 34 drawn | 0 |
| Space (root) | Card: header band + rows | header 46 | 0 |
| Worktree space, depth 1 | Card inside its parent's card, after the parent's agents, on a left rail | header 46 | 12 |
| Worktree space, depth 2 | Card inside the depth-1 card | header 46 | 24 |
| Worktree space, depth 3 and deeper | Not drawn inline. One dashed row in the depth-2 card: "2 worktrees nested deeper", status counts, chevron. Tap opens the depth-2 worktree as a Space-tree screen rooted there, where its children start again at indent 0 | 38 | 24 |
| Agent | Row inside its space's card | min 52 | 0 inside the card |
| Subagent, background shell | Folded into two counts on the agent row; unfolded, lines under the agent on a thin rail | 28 each | 21 + rail |
| Subagent of a subagent | In the tree: only the first level is shown, a deeper one adds "+2" after its parent's line. The agent sheet's Activity block shows the full nesting (up to the desktop's 6 levels) | | |

Indent is capped at 24 px, so an agent's name always has at least 250 px at 390 wide. Connector glyphs (`├╌ ╰╌ ┆`) are replaced by the rail line in the connector color.

### 3.2 Space card header

Line 1: name (space title color, 700; worktrees 500), notify bell (orange) when a terminal in it is watched, a "new" tag and green border while it is fresh (made by an ez job, not opened yet on either device). Right: PR tokens for its branch (at most three glyphs and `#N`; the full set is in the sheet), `+` (new agent there), chevron (only when it has agents).

Line 2 (mono, dim): branch icon and branch, `↑N` in the ahead color, `↓N` in the behind color. The branch is hidden when it equals the space's name, as on the desktop; the default branch is shown on the phone because line 2 would otherwise be empty and ahead/behind would lose its anchor.

Folded card: the header alone, with status counts (dot + count per status, most urgent first) in place of the PR tokens' left neighbor.

Active space on the computer: its card has the active border color and the brighter title. This tells the phone user what the computer is showing; it is information, not selection.

### 3.3 Agent row

- Status mark (section 8.3).
- Line 1: name. Same rule as the desktop: the pane's name, else a named tab, else the program.
- Line 2 (dim): what it is doing (the terminal title, when it says more than the name), else the program; then "· status age" ("blocked 2m", "done 6m", "14m" while working).
- Right: review count `5/8` or a green check when its terminal is a codediff review; the PR tokens of its own checkout when that is on another branch than its space; running subagent count (robot, yellow) and running shell count (`$`, cyan) as chips. Tap a chip to unfold the lines under the row.
- Focused on the computer: the row has the focused-row fill fading right. Again information only.

**Blocked emphasis.** A blocked agent gets a 3 px pink bar at the row's left, the pulsing dot, and the question in a mono box under line 2. Its card gets the pink border and glow. The blocked count climbs to every folded ancestor: the group header, a "+N more" row, the machine header, the Spaces subtitle and the Inbox badge all show it. A blocked agent inside something folded is therefore never invisible.

### 3.4 Subagent and shell lines

Unfolded under an agent (per agent, kept on the phone; a global "Show subagents and shells" switch mirrors `ctrl-b a`):

- Subagent: state mark (three-dot snake while running, check when done, `✕` failed, `!` interrupted), description's first line, kind pill when it is not general-purpose, timing at the right ("48s" running; "2m·5m ago" ended).
- Shell: `$` chip (`~` for a monitor), the description, else the command in mono, state mark, timing.
- Up to 3 lines, then "+N more" which opens the agent sheet at Activity. Finished ones linger 30 s as on the desktop. The sheet has the Current / History switch (the desktop's clock button).

### 3.5 Review row

A terminal with `codediff.left` / `codediff.total` that is not an agent gets its own row in the space's card: review icon in the review color, the pane's name (else its tab's, else "Review"), `5/8`, or a green check when all files are viewed. Tap opens that terminal. Long-press: "dotfiles review: 3 of 8 files left to review".

### 3.6 Creating row (ez job)

A dashed green row after the repo's worktrees: pulsing dot, session name, "creating…" and the job's stage ("fetching origin") when ez reports one. Not tappable; long-press shows "ez is making this worktree" and Cancel is not offered (ez has no cancel). When the job finishes the row becomes the new space's card with the green "new" state. When it fails the row turns pink for 10 s with "failed", then leaves; the failure also lands in the Inbox and as a push.

### 3.7 "+N more" rows

- **Spaces**: "+2 more spaces" with their status counts, at the end of the sibling list that lost them. Tap opens a sheet titled "Minimized · 2" listing the hidden spaces as cards (same card, same long-press), each with **Restore**. A space hidden on the phone only is counted in the same row with a phone tag ("1 hidden here") and restores locally.
- **Groups**: "+1 more group" with the names, at the end of the machine's section. Its sheet lists each group: name, status counts, **Restore**.

### 3.8 Links (`ofir.link.*` and space links)

A terminal's `ofir.link.<token>` labels and a space's `links` in `ofir.space-meta` are web links attached to a token in the row. On the phone:

- A row token that has a link (the PR `#N`, a custom `$token`) is tappable by itself and opens the link (PR `#N` opens the PR sheet first; the sheet has Open PR).
- The agent sheet and the space sheet list every link under **Links**: token name, host, open-in-browser mark. This is where links with no visible token are reached.
- `token_link_click` modifiers (cmd, ctrl+alt) have no phone meaning: a tap always opens.

### 3.9 Groups

As on the desktop: a machine with no groups shows no group headers. With groups, "Ungrouped" is shown last and never folds. A folded group shows "N spaces" and status counts (a count is shown for every status on the phone, not only above 1, because there is no hover to disambiguate). Empty groups keep their header with "empty". The desktop's "peek" (jump to a folded group's number) is keyboard-only and dropped; opening an agent inside a folded group from the Inbox does not unfold the group.

---

## 4. Sheets

### 4.1 Agent sheet (M04)

Every field of the desktop agent hover card, then what the row had to leave out, then actions.

| # | Block | Content | Source |
|---|---|---|---|
| 1 | Title | Status mark and the session's title: `/rename` title, else AI title, else the row's name. Up to 3 lines | transcript |
| 2 | Last prompt | Purple bubble with `❯`: the last prompt you typed. Up to 4 lines, tap to expand | transcript |
| 3 | Recap | Italic box with the restore icon, shown only when the recap is newer than the last reply | transcript |
| 4 | Last turn | The agent's last reply as plain text. With a recap it is folded under a "Last turn ›" header (stays open per agent once opened); without one it is open, 8 lines, "Show more" | transcript |
| 5 | Forked from | "⑂ Forked from" and one link: dot (green = running, dim = not), the parent chat's title (else the start of its last prompt, else a short id) | `claude-forks.tsv` |
| 6 | Forks | "⑂ N forks", newest first, at most 8, then "+N more" | same |
| 7 | "Reading the transcript…" | While loading with nothing cached | |
| 8 | Status line | Pill: status and for how long ("working · 14m"). Right: model and context ("fable 5.2 · 203k context") | status, transcript |
| 9 | Branch | Icon, branch; tap copies | transcript, else git |
| 10 | Folder | Icon, `~` path; tap copies the full path | transcript, else cwd |
| 11 | Where (phone addition) | Machine · space · tab, and the terminal id at the right (tap copies). The desktop shows this by position in the sidebar | layout |
| 12 | Its PR | The PR tokens and title of its own checkout's branch, when it has one. Tap → PR sheet | PR doc |
| 13 | Review | "5 of 8 files left to review" when it is a review terminal | labels |
| 14 | Activity | Running counts, Current / History switch, the full subagent tree (kind, description, state, timing) and shells (`$` / `~`, description or command, state, timing), "+N more" / "show fewer" at 10 | transcript, subagent metas |
| 15 | Links | `ofir.link.*` tokens | labels |
| 16 | Watching | "Watching a command: you'll be notified when it finishes" when its terminal is watched | `notify.watched` |

An agent without a transcript (codex, a shell), or on another machine, gets blocks 1 (row name), 8 to 16 only, as the desktop gives "the title and the footer only".

Tapping a lineage link: if a terminal runs that chat, go to it; if not, a confirm sheet "Open this chat again? It resumes in a new space in ~/…/herdr-app on mbp." (the desktop's `fork.open`).

**Actions.** Four buttons, then a list under More.

| Action | Desktop origin | Notes |
|---|---|---|
| **Open** (primary) | click the row | Terminal screen |
| **Fork chat** | "Fork chat", "Fork chat → split", `ctrl-b f` | Claude chats on the paired computer only; otherwise absent. Opens the fork sheet (5.3) |
| **Pin / Unpin** | phone's own | Pins the agent in the Inbox (existing `herdr.pinned`) |
| Reply y / n / continue | phone's own | Shown in place of Pin while blocked |
| Rename | "Rename" (`pane.rename`) | Text sheet |
| Mark unread / Mark seen | phone's own | Existing |
| Show in Spaces | | From Inbox and Search only |
| Move to another space… | drag an agent row onto a space or group | Picker of spaces on the same machine; moves the whole tab on the computer. Says so: "Moves its tab on mbp" |
| Move to *mobile-tree* | "Move to <label>" | Only when the computer detected its agents work in another worktree |
| Notify when its command finishes / Stop watching | `ctrl-b m` | Paired computer only |
| Send back to *parent* | "Send back to <parent name>" | Kept sub-agents only |
| Copy terminal id | "Copy terminal id" | |
| Copy last reply | phone's own | Easier than selecting in xterm |
| Close pane | "Close pane" | Confirm: "Close fix pairing race? Its program is stopped." |

Left out, with reasons: Split right / Split down and Zoom (pane geometry, not shown on the phone); "Send right-clicks to pane" (no right click).

### 4.2 Space sheet (M05)

| # | Block | Content |
|---|---|---|
| 1 | Tile and name | A worktree icon for a worktree, else the space's initial. Name (tap copies). "worktree of herdr-app" when nested; "group work" when grouped |
| 2 | Status pills | One per status with its count, most urgent first; plus "watching N command(s)" when the bell is on |
| 3 | Agents · N | Only when the card is folded in the tree (unfolded, the tree lists them): up to 6 rows of dot, name, detail, age; "+N more" |
| 4 | Pull request | Glyph, `#N`, title (2 lines), the full token set. Green for open, dim for draft, purple for merged. Tap → PR sheet |
| 5 | Tabs · N | Tabs without an agent: number, program icon, name (else what its panes show), other programs in it, folder. Up to 6, "+N more". Tap opens that tab's terminal. Web panes are listed here too |
| 6 | Links | The space's link tokens |
| 7 | Where | Branch with `↑N ↓N` (tap copies), folder (tap copies the full path), machine |

**Actions.**

| Action | Desktop origin | Notes |
|---|---|---|
| **New agent** (primary) | header `+` / "New agent" button (runs `on_new_space`) | "New tab" on a machine that has no default agent |
| **New worktree** | "New worktree" | Git repos only. Flow 5.4 |
| **Open worktree** | "Open worktree" | Git repos only |
| Rename | "Rename" | On the computer |
| Minimize on the computer / Restore | "Minimize" / "Restore", the header's `−` | Says "on the computer" because it changes every desktop window |
| Move to group › (on the computer) | "Move to group ›" | Group list of its machine, Ungrouped, New group… See open question 1 |
| Pin, move or hide on this phone | phone's own | Opens Arrange with this space lifted |
| Skip in jump numbers | `ctrl-b -` | Dropped (keyboard) |
| Remove worktree… | "Remove worktree" | Linked worktrees only. Flow 5.4 |
| Close | "Close" | Confirm: "Close mobile-tree on mbp? Its 3 terminals are stopped." |

### 4.3 Pull request sheet (M06)

Every field of the PR card and of its two side popups (Checks, a reviewer's threads), in one scroll.

| # | Block | Content |
|---|---|---|
| 1 | State and title | Green dot (open) or the state glyph. Title, up to 3 lines. Ticket keys (`DR-1234`) are links to the tracker |
| 2 | Meta line | `#N` (link), state pill: "open" green, "draft" dim, "queued" orange, "merged 2h" purple, "closed" red; author login; "+1,284 −317 · 23 files"; age ("now", "5m", "2h", "3d") |
| 3 | Description | Excerpt up to 280 characters, italic, document icon, up to 5 lines |
| 4 | Checks | Summary: "14 passed · 1 failed · 2 running · 3 skipped". Then up to 8 failing or running checks: glyph, name, "failed" / "running"; tap opens the run. "Running…" or "Nothing failing" when the list is empty. "N more" past 8 → the checks page |
| 5 | Review | "Approved", "Changes" followed by who asked for them, or "Review"; "Conflicts" when it has them |
| 6 | Threads | One chip per reviewer with open threads (login and count, most threads first; all bots last as "bot"). Under the chips the newest open thread: author, last two path segments of the file, "N replies", age, the opening comment (up to 320 characters) in a purple bubble. Tap a chip → that reviewer's threads sheet (header "ogulcancelik · 2 unresolved", up to 8 threads, "N more"); tap a thread → the comment on GitHub. Fallback without per-thread data: "N threads" and "N bot" |
| 7 | Agents on this branch | Status mark, agent name, space at the right; tap → Terminal. No agent: the spaces on that branch; tap → Space screen. Neither, and not merged: one row "Create workspace · branch-name" → worktree flow with the branch filled in. No space open on that repo: "No space for this repo. Open a space in a herdr-app checkout first." |

A merged PR shows blocks 1 and 2 only, as on the desktop.

**Actions.** Open PR (browser), Checks (checks page), Threads (first open thread), Copy link; under More: Copy branch name, Open the repo's pull requests, Refresh.

### 4.4 Group sheet

Header: name (italic), machine, "3 spaces · 5 agents", status pills. A phone tag when the group exists on this phone only.

| Action | Desktop origin | Notes |
|---|---|---|
| New space in *work* | header `+` | Opens New space with the group remembered; the new space joins it |
| Fold / Unfold | click the header | |
| Move up / down, hide on this phone | phone's own | Arrange |
| New group | "New group" | Name sheet: field "group name", [Cancel] [OK], error "Type a name." |
| Rename | "Rename" | Same sheet, [Rename] |
| Minimize on the computer / Restore | "Minimize" / "Restore" | |
| Delete | "Delete" | Confirm: "Delete group work? Its 3 spaces go to Ungrouped. Nothing is closed." |

On Ungrouped only New group is offered, as on the desktop. Whether New group, Rename and Delete act on the computer or on the phone is open question 1; the mockups assume phone-only groups are made in Arrange and these three act on the computer's group.

### 4.5 Machine sheet

Name, "This computer" or "through mbp", connection state and core version, "N spaces · N agents · N blocked". Actions: New space there, Fold / Unfold, Retry (when not connected), Open in Machines.

### 4.6 Tab sheet (from the Space screen)

Tab number and name, "2 panes", "pane zoomed" / "group zoomed", "minimized: a, b" (the tab hover preview's text; the split skeleton is not drawn). Actions: Rename, New tab here, Let Herdr name this tab again (`auto-rename.reset`, only when it was renamed by hand), Close.

---

## 5. Flows

### 5.1 New space (M10 to M12)

Three steps in one full-screen flow with a progress bar; Back keeps every choice. It mirrors the desktop dialog section by section.

**Step 1: What do you want to run?**
- Tiles, single choice, in the desktop's order: the default tile (named after `on_new_space`'s command, tagged "default"; else the first installed agent), Terminal, every other installed agent. Agents not installed on the chosen machine are not shown.
- First message, "What should it do? (optional)". Disabled with the desktop's reasons: "A terminal takes no first message: it's a plain shell." / "AI runs a command line, which can't take a first message. Pick an agent to give it one."
- Links: "Resume a past chat…" (Search, Past chats), "New agent in a space that is open…" (today's form).
- States: "Could not check installed agents." with Terminal still offered.

**Step 2: Where? / Where on devbox?**
- Machine chips: "This computer" and one per remote. A machine that is not connected is dimmed; tapping it says "devbox is not connected" with [Open Machines]. Changing machine reloads tiles and projects.
- Search: "Search projects, or paste a folder".
- Project cards in the desktop's order: the folder of the agent you came from, tagged "here" (when the flow was opened from a space or agent); ez repos, most recently used first, tagged "open" when a space is inside; folders of open and recently closed spaces ez does not know; home when ez listed nothing. While searching: unregistered projects under ez's roots, tagged "not opened yet"; a typed `/…` or `~/…` path that exists becomes the first card, tagged "use this folder".
- Card: name, branch, `~` path, tags, and **Start ▸** (create now with the chosen program, skipping step 3).
- "Browse…" is replaced by pasting a path: the phone cannot show the computer's folder picker.
- States: "Loading your projects…"; "ez is not installed here: showing open and recent spaces."; "Nothing found. Paste a folder's full path."

**Step 3: Branch and options** (skipped automatically when the folder is not in git)
- Summary card of steps 1 and 2.
- Switch "Work on a new branch": "Makes a separate copy of the project for this branch, so other work is not disturbed." Adds "The project is added to ez's list" when the repo is not registered.
- Branch field, prefilled `wip-MMDD`, "from master". Validation inline with the desktop's messages ("Type a branch name.", "'x y' is not a valid branch name: no spaces.", and the rest).
- "Or continue one": up to 10 recent branches as chips with their mark: "open" (Create shows that space), "has a folder" (Create opens a space there), "on origin".
- More options: space name ("empty: herdr-app"), first tab's name, "Open on the computer in the background" (default on when created from the phone, so the computer's window is not pulled away from what it shows; off switches the computer to it).
- Button: "Create space", "Create branch and space", or "Open branch in a space". Busy: "Adding the project…", "Starting the branch…", "Making the branch…".
- Errors, in a red bar above the button, choices kept: the desktop's six ("devbox is not connected. Choose another machine, or connect it in Machines.", "Choose a folder: a full path that starts with / or ~.", "This choice can't take a first message. Pick an agent, or clear the message.", "This folder is not in a git repository, so it can't have a branch.", "Could not create the branch: …", "ez made the branch but did not say where.").

**After Create.**
- No branch: the space exists at once; the phone opens its first terminal.
- Branch through ez in the background: toast "Creating inbox-swipe · Its space opens when the worktree is ready."; the phone goes to Spaces, scrolled to the dashed creating row. When ready the row becomes a green "new" card and a push arrives if the phone was closed.
- The space appears on the computer too, in its sidebar (decision 4). If it was made from a group's `+` it joins that group on the computer.

### 5.2 New agent in an open space

Today's form, reached from the `+` sheet or a space's `+`: machine, space, folder (defaults to the space's; recent chips), agent tiles, first prompt. From a space's `+` it is prefilled and one tap on **Start agent** with the default agent (the desktop's `+` on a space header runs `on_new_space` at once; the phone asks because a mistaken tap starts a paid agent).

### 5.3 Fork chat (M13)

1. Agent sheet → Fork chat. Offered only for a Claude chat with a transcript on the paired computer.
2. Fork sheet: the chat being forked (status, title, place, context size); one sentence on what a fork is ("a new chat that starts from everything this one has said so far. This chat keeps going and is not changed."); "First message for the fork (optional)"; "Open it as: New tab in herdr-app / Split beside it"; a line on the name ("The tab is named “mobile design spec ⑂” and shows on mbp too").
3. **Fork**. Button shows "Forking…" for up to 30 s.
4. Success: the phone opens the fork's terminal. Both chats now show each other in their sheets.
5. Failures, as toasts with the desktop's wording: "No Claude chat to fork here"; "The fork did not start within 30 s: its message was not sent" (with [Open the new tab]).

Fork at an earlier message and fork into a worktree are not offered: the desktop does not have them.

### 5.4 Worktrees: new, open, remove

**New worktree** (space sheet, PR sheet's "Create workspace", `+` sheet). Sheet: "New worktree of herdr-app"; the desktop's explanation ("A new ez session and a space on its worktree. A branch that exists is checked out; a new one starts from origin's main, or from the main checkout's branch when that isn't main." or the git wording when ez does not know the repo); field "branch name"; [Create]. A branch that already has a checkout opens its space instead and says so. Errors: "Type a branch name.", ez's or git's last error line. Result: the creating row, as in 5.1.

**Open worktree.** Sheet: "Open worktree of herdr-app · 6 checkouts"; filter "filter worktrees"; rows: branch (or "detached"), "main checkout" tag, "open" when a space shows it, else its last-commit age, the `~` path. Tap: goes to the space that shows it, or makes a space on that checkout. "No matching worktrees." / "… is not in a git repository."

**Remove worktree.** Confirm sheet "Remove worktree mobile-tree?" with the desktop's sentence ("Closes the space and deletes ez session mobile-tree with its worktree ~/worktrees/herdr-app/mobile-tree. The branch stays."). Warnings in pink: "It has uncommitted changes: they will be lost."; "Submodule X has commits that aren't pushed anywhere: they will be lost." Blocking states replace the button with the reason: "This is the repository's main checkout, not a worktree."; "This worktree is locked: reason."; "ez session X has child sessions (a, b). Delete those first."; "It changed since this opened." with [Remove anyway]; "The space's terminals haven't stopped yet." with [Check again]. The button is a hold-to-confirm (0.8 s) when there are warnings.

### 5.5 Resume a past chat

Search → Past chats → row → preview → **Resume**. A chat that is open goes to its terminal. Otherwise a new space is made in the chat's folder on its machine (home when the folder is gone) with fr's resume command, wrapped as the desktop wraps it; the phone opens its terminal and the space appears on the computer. Error: "fr has no resume command for kimi".

### 5.6 Pull requests and checks

Tab → repo → row → PR sheet → a check → the run in the browser. Or from the tree: a space header's `#N` → PR sheet. Or from a push (when enabled): the PR sheet directly. "Create workspace" on a PR with no agent leads to 5.4.

### 5.7 Reply to a blocked agent

Push "claude · herdr-app needs you" → Terminal with quick replies (today). Or Inbox row → `y` on the row. Or tree → the blocked row → Terminal.

### 5.8 Notifications

**Push kinds** (Settings switches; all sent by the host on the paired computer; "Hide agent text" applies to all):

| Kind | When | Title / body | Tap opens | Default |
|---|---|---|---|---|
| Needs you | An agent is blocked or errored for 10 s | "claude · herdr-app needs you" / the question | Terminal | on (existing) |
| Finished | A turn ended and is still unseen after 10 s | "claude · herdr-app finished" / last line | Terminal | off (existing) |
| Command finished | A watched terminal's command ended (notify mod) | "herdr-app\|3" / "just test finished (exit 0)" | Terminal | on |
| Worktree ready | An ez create job finished | "inbox-swipe is ready" / "Its space is open on mbp." | Space screen | on |
| Worktree failed | An ez create job failed | "Couldn't create inbox-swipe" / ez's error, else "The ez job failed." | Inbox row with View log | on |
| Pull request (see open question 5) | Checks failed, changes requested, approved, merged, on your PRs | "#412 checks failed" / "test (linux)" | PR sheet | off |

One push per episode, replaced by tag as today. A notification is not sent for something the phone has on screen.

**In-app.** A toast slides from the top for 4 s with one action (the desktop's toasts: "Creating inbox-swipe", "Copied t14", "Watching t14: you'll be told when its command finishes.", "Stopped watching t14.", fork and resume errors). Toasts that need an answer do not exist; anything that must not be missed (failed job, failed command) is also an Inbox row. Error toasts stay until dismissed. `aria-live="polite"`; errors `assertive`.

### 5.9 Phone layout: arrange and reset (M03)

**Model.** The tree is computed as: the computer's layout (order, groups, nesting, minimized), then the phone's list of changes applied on top. The phone stores changes, not a copy: "move space X after Y", "put X in group G", "pin X", "hide X", "phone group G with name N at position P". When the computer adds, removes or moves something, the phone's changes re-apply to the new base; a change whose target is gone is dropped silently. A new space from the computer appears where the computer has it, relative to its neighbors.

**What is phone-only.** Order of spaces, groups and machines; which group a space is in; phone-only groups; pins (a "Pinned on this phone" section above the first machine); hiding a space or group; folding (not counted as a change: the desktop keeps folding per window too).

**What is not.** Rename, close, minimize, remove worktree, move an agent's tab: these act on the computer and their labels say so.

**Arrange screen.** Entered from Spaces `⋯`, a sheet's "Pin, move or hide on this phone", or the pill. Rows flatten to one line each with a grip; agents are not shown. Drag a space within or between groups of its machine (a worktree moves with its root, as on the desktop); drag a group; tap the pin. Rows changed on the phone carry a small phone mark and a note ("from Ungrouped"). Bottom: "New group on this phone", "Reset to PC layout · 3 changes", and one sentence listing the changes. A banner at the top says once: "Changes here stay on this phone. Your computer's sidebar does not change." [Done] leaves.

**Reset.** Confirm sheet: "Reset to PC layout?" and the list of what is undone, each with its own Undo ("dotfiles: back to Ungrouped", "herdr-core: unpinned", "group later: removed"). [Reset all] [Cancel]. After reset the pill is gone.

**Keeping it quiet.** Outside Arrange there are exactly two signs: the pill at the top of Spaces, and a phone mark on phone-only groups and on "+N more" when something is hidden here. No per-row badges in the tree.

---

## 6. Data the phone needs (for parity to be possible)

Not a technical design; a list so the parity table can be checked against what exists.

| Information | Where the desktop gets it | Phone has it today? |
|---|---|---|
| Spaces, tabs, terminals, web panes, status, title, labels, cwd | core + `herdr-app` doc | yes |
| Groups, worktree nesting, minimized, links, skip | doc `ofir.space-meta` | no (`doc.get` exists) |
| PR data | doc `ofir.pull-requests` (the computer polls `gh`) | no |
| Branch, ahead/behind per space and per agent | `git` on the computer | no: needs the host to run it or the desktop to publish it |
| Agents per branch | shared value `tree-sidebar.branch-agents` | no; can be derived from the row above |
| Watched terminals | shared value `notify.watched`, labels `notify.done` / `notify.cmd` | labels yes, shared value no |
| Fresh spaces, ez jobs | `ez job list --json`, shared `tree-sidebar.ez-fresh` | no: host runs ez |
| Agent card text, subagents, shells | tail of the `claude.transcript` file, subagent metas | no: host reads files |
| Fork lineage | `~/.local/state/herdr-app/claude-forks.tsv` | no: host reads it |
| Projects, branches | `ez repo list`, `ez workspace list`, `ez repo branches` | no: host runs ez |
| Past chats | `fr --json`, `fr --snippet` | no: host runs fr |
| Installed agents, default command | programs table, `settings.json` `on_new_space` | install check only |
| Review progress, codediff | labels | yes |
| Fork, new space, worktree, rename, close, move tab, group edits | app commands on the computer | no: needs a way to ask the desktop app (or the host) to run them |

Two notes for whoever plans the build: shared values and `localStorage` state live in the desktop app, not in core, so the phone reaches them only if the desktop publishes them to a doc or the host; and commands such as `fork.tab`, `space.new` with `argv`, or `tree-sidebar.move-to-group` run in the desktop app, so "create from the phone, adopt on the PC" needs the desktop app running or the host able to do the same work.

---

## 7. Parity matrix

Every piece of information the desktop mods show, and where the phone shows it. "Row" means the tree and Inbox row; "sheet" the long-press sheet. **Dropped** entries give the reason; "keyboard" means it exists only to serve keyboard use (decision 2).

### 7.1 tree-sidebar: space header

| Desktop information | Phone surface |
|---|---|
| Space name (weight and color by main / worktree, active) | Card header line 1; worktrees lighter weight; active space has the active border and title color |
| Jump number (`index`) | **Dropped** (keyboard: `ctrl-alt-N` target) |
| Branch (hidden when default or equal to the name) | Header line 2; shown for the default branch too. Sheet: Where |
| Ahead `↑N`, behind `↓N` | Header line 2, same colors. Sheet: Where |
| Notify bell and tooltip "Watching a command: you'll be notified when it finishes" | Bell in header line 1; sheet pill "watching N command(s)"; Space screen marks the tab |
| Status counts when folded (dot per status) | Folded card header: dot and count per status |
| PR tokens beside the branch (conflict, CI, threads, bot threads, review, merged, queued, draft mark, `#N`) with tooltips ("Merge conflict", "Checks passed", "Checks failed", "Checks running", "N open review threads", "N open bot threads", "Approved", "Changes requested", "Review required", "Merged", "In the merge queue") | Header right: up to three most urgent glyphs and `#N`; full set and their words in the space sheet's PR block and the PR sheet |
| CI running pulse | Same glyph pulses (static under reduced motion) |
| `+` (new agent / new tab) and its tooltip | Header `+`; space sheet's primary action; label "New agent" or "New tab" by the same rule |
| Minimize `−` / Restore `+` | Space sheet: Minimize on the computer / Restore; "Hide on this phone" in Arrange |
| Fold chevron | Chevron |
| Header band and divider colors | Card header gradient and line (tokens `--band`, `--band-line`) |
| Active space border | Card border in `--active-border` |
| Blocked card glow | Pink border and glow on the card |
| Fresh (green) card for a space an ez job made | Green border and "new" tag until opened |
| Plain tooltip: name, "branch X", folder | Space sheet |
| Drag space onto space (reorder), right third "↳ nest" | Arrange (phone-only reorder). Nesting by hand: **Dropped**: it rewrites `ofir.space-meta` parents, which is a computer layout change; the phone shows nesting, it does not edit it |
| Drag space onto a group header | Arrange (phone-only) and "Move to group › (on the computer)" |
| Elbow connectors between a space and its worktrees | Nested cards on a rail |
| Row gaps (`row_gap`, `subspace_row_gap`) | 8 px between cards; not configurable |

### 7.2 tree-sidebar: space hover card → space sheet

| Desktop information | Phone surface |
|---|---|
| Number tile (jump number, tree glyph for a worktree, "·") | Tile with a worktree icon or the initial; the number is dropped (keyboard) |
| Name, copy on click | Sheet block 1, tap copies |
| "worktree of X" | Sheet block 1 |
| "+ New agent" / "New tab" button | Primary action |
| A pill per status "N status" | Block 2 |
| "Agents · N" list while folded: dot, name, detail, age, focused highlight, "+N more" | Block 3 |
| PR box: glyph (PR or merged), `#N`, title, color by state | Block 4 |
| "Tabs · N": number, program icon, name, other programs, folder, active highlight, "+N more"; click selects | Block 5; tap opens the tab's terminal. Also the whole Space screen |
| Branch with `↑N ↓N`, copy | Block 7 |
| Folder, copy | Block 7 |
| Machine | Block 7 |

### 7.3 tree-sidebar: agent row

| Desktop information | Phone surface |
|---|---|
| Agent number, focused color | **Dropped** (keyboard: `ctrl-N` target) |
| Status mark: sand (working), pulsing dot (blocked), filled check (done), hollow check (idle), blank (unknown) | Same marks, section 8.3 |
| Name (pane name, else named tab, else program) | Row line 1 |
| Detail (terminal title when it adds something) | Row line 2 |
| Focused row fill / fade, focused title color | Fill fading right on the agent the computer has focused |
| Review count `5/8` or green check; tooltips "N of T files left to review", "review done, all T files viewed" | Row right; sheet block 13 with the sentence |
| Own-checkout PR tokens (agent on another branch than its space) | Row right (`#N` and worst signal); sheet block 12 |
| Running subagent count (robot) with tooltip "N subagents running" | Chip on the row; sheet Activity header |
| Running shell count (`$`) with tooltip "N shells running" | Chip on the row; sheet Activity header |
| Fold toggle "Show / Hide subagents and shells" | Tap the chips; Spaces `⋯` switch for all |
| History toggle (clock) "Show subagent history / current subagents" | Sheet Activity: Current / History |
| Plain tooltip: name, detail, "program · status · age", "branch X" | Row line 2 has program, status and age; branch in the sheet |
| Ghost rows while a tab moves, lift animation | Row slides to its new card (160 ms); nothing under reduced motion |
| Drag agent row onto a space / group (moves its tab) | Sheet: "Move to another space…" |
| Drag to reorder agents within a space (tab order) | **Dropped** on the phone tree: tab order is the computer's; the Space screen lists tabs in that order. (Could be added to Arrange later; no information is lost) |
| Right-click → agent menu | Sheet actions (4.1) |
| Easymotion keycaps over numbers | **Dropped** (keyboard) |

### 7.4 tree-sidebar: subagents and shells

| Desktop information | Phone surface |
|---|---|
| Subagent line: state icon (snake running, check done), description's first line, kind pill (not for general-purpose), timing ("48s"; "2m·5m ago"; "5m ago") | Unfolded lines under the agent (first level, 3 lines); sheet Activity (all) |
| Subagent nesting up to depth 6 | Sheet Activity; tree shows "+N" after a first-level line |
| Tooltip "kind: description" | The line shows both |
| Shell line: `$` or `~` chip, description else command (mono), state (spinner, check, `✕` failed / killed, `!` interrupted), timing | Same lines |
| Tooltip "shell: command" / "monitor: command" | Sheet Activity: tap a shell line to expand its full command |
| "+N more" / "show fewer" at 10 | "+N more" at 3 in the tree → sheet; at 10 in the sheet |
| Finished items linger 30 s | Same |
| Subagent and shell colors, focused variants | `--subagent`, `--shell` |

### 7.5 tree-sidebar: agent hover card → agent sheet

| Desktop information | Phone surface |
|---|---|
| Status dot and title (rename title, AI title, row name) | Block 1 |
| Last prompt bubble with `❯` | Block 2 |
| Recap (only when newer than the reply) | Block 3 |
| "Last turn" (folded under a recap; stays open per agent) | Block 4 |
| "⑂ Forked from" + link, running dot | Block 5 |
| "⑂ N forks", up to 8, "+N more", running dots | Block 6 |
| Link label rule (title, else prompt start, else short id) | Same |
| Click a link: focus, or resume in a new space | Tap: go to it, or confirm and resume |
| "Reading the transcript…" | Block 7 |
| Status pill "status · age" | Block 8 |
| Model and context ("opus 5.5 · 203k context") | Block 8 |
| Branch, copy | Block 9 |
| Folder (`~`), copies the full path | Block 10 |
| No transcript / other machine: title and footer only | Same reduced sheet, with a line saying why |
| Card closes on key press, press, etc. | Not applicable: a sheet closes by swipe or scrim |

### 7.6 tree-sidebar: review, creating, minimized, links, machines

| Desktop information | Phone surface |
|---|---|
| Review row for a non-agent terminal: name (pane, tab, "Review"), `5/8` or check; click focuses | Review row in the card (3.5); tap opens the terminal |
| "Creating" card: pulsing dot, session name, "creating…", tooltip "ez: stage" / "ez is making this worktree" | Creating row with the stage inline (3.6) |
| ez failure toast "Couldn't create X" / error / click opens the log | Push + Inbox row with View log (log opens in a terminal running `less`) + pink flash on the row |
| "+N more" row with status dots; "show fewer"; tooltip "Hide minimized spaces" | "+N more spaces" row → Minimized sheet |
| "+N more" hover card: header "Minimized" and count, the hidden spaces as cards, Restore | Minimized sheet |
| Linked tokens (`ofir.link.*`, space `links`), underline, click modes | Tappable tokens; Links block in sheets (3.8). Click modifiers dropped (no modifiers on a phone) |
| Machine section header: name, `+`, chevron; folded state | Machine header |
| "New space there" row of an empty machine | Empty machine state with [New space there] |
| Rail mode (narrow sidebar: initials, numbers) | **Dropped**: a desktop width mode; the phone has one width |
| Worktree auto-move of an agent's tab (worktree_spaces) | Happens on the computer; the phone sees the tab in its new space. Sheet action "Move to X" when detected but not moved |
| `toggle-skip` (leave a space out of jump numbers) | **Dropped** (keyboard) |
| Text sizes, glyph font, connector text, highlight_from props | **Dropped** as settings; the phone has its own type scale (section 8) |

### 7.7 Sidebar groups (WIP)

| Desktop information | Phone surface |
|---|---|
| Group header: italic name, `+` ("New space in X"), chevron | Group header |
| Folded: status dots and counts (count only above 1) | Folded header: counts for every status, plus "N spaces" |
| Jump number on a folded group; "peek" tag and behaviour | **Dropped** (keyboard) |
| "Ungrouped" header, last, only with groups, never folds, `+` "New space" | Same |
| Empty group keeps its header | Same, with "empty" |
| "+N more groups" row; hover card "Minimized", each group with name, dots, Restore | "+N more groups" row → sheet |
| Rail cells (initial / number), tooltips | **Dropped** (rail mode) |
| Group menu: New group, Rename, Minimize / Restore, Delete | Group sheet |
| Ungrouped menu: New group only | Same |
| "Move to group ›" list: groups, Ungrouped, New group… | Space sheet → list |
| Naming dialog: "New group" / "Rename group", "group name", Cancel, OK / Rename, "Type a name." | Name sheet, same words |
| Drag space onto header (same machine; family moves; lands last) | Arrange (phone-only); the sheet action for the computer |
| Drag agent onto header (tab moves to the group's space for its folder; one is made if missing) | Agent sheet "Move to another space…" lists the group's spaces; "a new space in group work" as the last choice |
| Collapse per window | Fold per phone |
| Minimize shared across windows | Shown from the computer; "Minimize on the computer" to change it |

### 7.8 pull-requests

| Desktop information | Phone surface |
|---|---|
| Panel header "Pull requests", caret, open count when collapsed; tooltips "Show / Hide pull requests" | Tab title and subtitle "N open"; the tab bar item needs no fold |
| "Loading…", "No pull requests", "No watched repos" | Same texts |
| Global error line `⚠ …` (gh not found, rate limit two wordings, gh's first error line) | Yellow banner with the same wording |
| Per-repo error line; repo keeps previous PRs | Banner under the repo heading; rows dimmed |
| Internal fault stack trace | **Dropped**: a developer aid; the phone shows "Pull requests could not be shown" with Copy details |
| Polling pauses when hidden, backs off | Subtitle "checked Ns ago"; "your computer is not polling" when stale |
| Repo heading: name (slug when ambiguous), rule, open count or `⚠`, tooltip slug / error, click → pulls page | Repo heading, same; tap → pulls page |
| Order: open newest first, then merged within `merged_hours` | Same |
| Row: `#N`, `◌` for drafts, branch (falls back to title), dim for draft / merged | Row: number, title, branch, draft tag, dimming |
| Row glyphs in order: conflict, review (approved / changes / required), human threads + count, bot threads + count, queued, merged, CI (pass / fail / pending pulse) | Same glyphs, same order, same colors |
| Checks toggle `▸ / ▾` only when the PR has checks | Chevron |
| Expanded checks: failing then running, glyph + name, click → run; summary "N passed – N skipped +N more" → checks page | Same under the row |
| Click row → PR URL | Tap → PR sheet; Open PR is its primary button (one more tap, in exchange for the card's content) |
| Hover card: state mark, title with ticket links | Sheet block 1 |
| `#N` link, state pill (open / draft / queued / merged age / closed), author, "+A −D · N files", age | Block 2 |
| AGENTS: status mark, label, space; click focuses | Block 7 |
| Spaces on the branch when no agent; click selects | Block 7 |
| "Create workspace" + branch + plus | Block 7 |
| Toast "No space for this repo" / "Open a space in a X checkout first." | Inline in block 7 |
| Status line: check counts (pass / fail / pending, or "N skipped") | Block 4 summary |
| Review word: "Approved" / "Changes" (+ who) / "Review" | Block 5 |
| "Conflicts" | Block 5 |
| Reviewer chips: glyph, login, count; bots grouped as "bot" | Block 6 |
| Fallback "N thread(s)", "N bot" | Block 6 |
| Description excerpt (280 chars, italic, 5 lines) | Block 3 |
| Merged PR: listing facts only | Same |
| Side popup CHECKS: "N passed · N failed · N running · N skipped", up to 8 with "failed" / "running", "Running…", "Nothing failing", "N more" | Block 4 |
| Side popup threads: login or "BOTS", "N unresolved", up to 8: author (bots), file's last two segments, "N replies", age, opening comment (320 chars) in a purple bubble, click → comment; "N more" | Block 6 shows the newest; the reviewer's threads sheet shows all 8 |
| Stored but not drawn on the desktop: per-reviewer state, requested reviewers, `comment` | Not drawn on the phone either (same information, not more) |
| Colors per token (`conflict`, `approved`, …) | `--pr-*` tokens |

### 7.9 tab-status (bottom tab bar)

| Desktop information | Phone surface |
|---|---|
| Tab position number | Space screen tab heading ("3"); space sheet Tabs block |
| Program icon; review glyph in its place during a review | Program icon on terminal rows; review icon and count on the tab heading |
| Agent status mark and color, 2 px status line | Status mark on each terminal row; the tab heading takes the most urgent |
| Tab name (hand name, else live title, else program / "Terminal") | Tab heading; agent row name |
| `(N)` panes when some are minimized; tooltip "H of N panes hidden" | Tab heading "2 of 3 panes hidden"; hidden panes are still listed, dimmed, so they can be opened |
| Review progress and tooltips | Tab heading and review row |
| Notify bell and tooltip | Bell on the tab heading |
| Inactive dimming, selected pill | **Dropped**: there is no selected tab on the phone; the computer's active tab is marked with a small "shown on mbp" dot instead |
| Fallback spinner / dot for tabs without an agent | Status mark "plain" (`›_`) with the same working / blocked / done colors |
| "Show sidebar" button | **Dropped**: the sidebar is a tab |
| Zoom mark and tooltip "Zoomed: showing one pane of this tab" | Tab heading "zoomed"; tab sheet |
| `+` → new-menu ("Start an agent", "New space") | `+` in the tab bar; `+` on a space |
| Window buttons | **Dropped** (window chrome) |
| Click, double-click rename, drag reorder, middle-click close, wheel switch | Tap opens; tab sheet: Rename, Close. Reorder dropped (see 7.3) |
| Tab menu: Rename, New tab, Close | Tab sheet |
| Hover preview: name, "N panes", "pane zoomed" / "pane zoomed in its group" / "group zoomed", split skeleton with icon, status dot and name per pane, focused border, hidden-by-zoom dimming, "empty", "minimized: a, b" | Tab sheet has the words; the Space screen lists each pane with icon, status and name, marks the focused one. The split skeleton drawing is **dropped**: geometry is not something a phone acts on, and each pane is still listed |
| Remembers which side panel was open per space | **Dropped** (files / changes panels are not on the phone; see open question 4) |

### 7.10 auto-rename

| Desktop information | Phone surface |
|---|---|
| The tab's automatic name (task title rules, program name rules) | The phone shows the names the computer gave; it does not rename by itself |
| A hand-renamed tab opts out | Tab sheet: "Let Herdr name this tab again" |
| Reset toasts ("Tab re-adopted", "Reset did not take", "Nothing to reset" ×3) | The same texts as toasts after that action |

### 7.11 notify

| Desktop information | Phone surface |
|---|---|
| Toggle on the focused terminal (`ctrl-b m`) | Agent sheet and Terminal header: "Notify when its command finishes" / "Stop watching" |
| Toasts: "Watching t: you'll be told when its command finishes.", "Stopped watching t.", "Only terminals on this computer can be watched.", "Focus a terminal to watch.", error | Same toasts; the action is absent on other machines, so the third is rarely seen; the fourth cannot happen |
| Notification: title "space\|tab", body "cmd finished (exit N)" / "finished (exit N)", success or error level; click focuses | Push "Command finished" with the same title and body; tap opens the terminal; non-zero exit also becomes an Inbox row |
| OS notification on the computer | Unchanged; the push is in addition |
| Bell on tab and space | Bells (7.1, 7.9) |
| Watch dropped silently when the terminal ends | Bell disappears |

### 7.12 resume

| Desktop information | Phone surface |
|---|---|
| Title "Resume"; status "loading…", fr's error, "N sessions" / "N sessions, top M" | Search → Past chats; the hint line under results |
| Account chips ("all accounts" + each) | Chips |
| Agent chips ("all agents" + each, in agent colors) | Chips, same colors |
| Search placeholder with keywords | Hint line; the keywords work |
| Row: agent icon or color bar and name, account, title / "(untitled)", short folder, age, "● open" or "N msg" | Result row, all fields |
| Preview: title, agent, account, full path, date and time; turns "you" / agent, markdown, highlights, "..."; "Loading…", "No conversation text." | Chat preview screen |
| "Nothing matches." | Same |
| Keys and footer hints | **Dropped** (keyboard); chips and taps do the same |
| Enter: focus a running session, else new space with fr's resume command; toast "fr has no resume command for X" | Resume button, same behaviour and error |

### 7.13 term-menu

| Menu item | Phone surface |
|---|---|
| Pane: Rename | Agent sheet |
| Pane: Split right, Split down | **Dropped**: pane geometry is not shown or edited on the phone |
| Pane: Zoom | **Dropped**: same; a zoomed tab is still marked |
| Pane: Send right-clicks to pane / Use Herdr right-click menu | **Dropped**: no right click on a phone |
| Pane: Fork chat, Fork chat → split | Agent sheet → fork sheet (both choices) |
| Pane: Move to X | Agent sheet |
| Pane: Copy terminal id, toast "Copied id" | Agent sheet |
| Pane: Send back to parent | Agent sheet |
| Pane: Close pane | Agent sheet |
| Tab: Rename, New tab, Close | Tab sheet |
| Space: Rename, Minimize / Restore, Move to group ›, New worktree, Open worktree, Remove worktree, Close | Space sheet |
| Group: New group, Rename, Minimize / Restore, Delete | Group sheet |
| Group-pick: groups, Ungrouped, New group… | Space sheet → list |
| Global: New space | `+` |
| Global: Keybinds | **Dropped** (keyboard) |
| Global: Theme: graphite / ink / moss / atom one dark | **Dropped**: the phone has one theme, ofirkai (decision 6) |
| Key hints at each item's right | **Dropped** (keyboard) |

### 7.14 sidebar-header, sidebar-footer

| Desktop information | Phone surface |
|---|---|
| Logo and "Herdr" / "Herdr 2" (app home suffix) | About sheet (existing "i"): app name; Machines card shows the home's suffix when the computer runs more than one |
| `+` "New space…" | Tab bar `+` |
| Search (picker) | Search tab |
| Help "Keybinds" | **Dropped** (keyboard) |
| "Open another Herdr window on these terminals" | **Dropped**: desktop windowing; the phone is already another view of the same terminals |
| Toggle sidebar / rail | **Dropped** (desktop layout) |
| Settings gear, update-ready dot | Gear → Settings; the About sheet already shows "Update" for the phone app. The computer app's update dot: shown on the paired machine's card as "Update ready on mbp" |
| Machine of the active space ("This computer" / name) | Machine headers; machine chip |
| "N agents · N blocked", dot pink when any blocked | Spaces subtitle; Inbox badge; per machine on Machines |
| `+` "Add machine" | Machines → Add; `+` sheet |
| Palette button and its key | **Dropped** (keyboard) |

### 7.15 new-space (WIP)

| Desktop information | Phone surface |
|---|---|
| Title "New space", close | Flow top bar |
| Machine chips, tooltips, dimmed when not connected (opens Settings → Machines), `+` add machine | Step 2 chips; disconnected → Machines; Add a machine in the `+` sheet |
| Tiles: icon, name, "default" tag; order; tooltips ("Runs `line`, your default for new spaces", "Starts X (`run`)", "A plain shell, nothing else started") | Step 1 tiles; the tooltip text as the hint line for the chosen tile |
| First message box, placeholder, enabled / disabled reasons | Step 1 |
| "Where?" / "Where on X?"; search placeholder and tooltip | Step 2 |
| "Browse…" (system folder picker) | **Dropped**: the phone cannot show the computer's picker. Pasting or typing a path covers it ("use this folder") |
| Project cards: name, branch, path, tags (here, open, not opened yet, use this folder, chosen), "Start ▸", tooltips | Step 2 cards; "chosen" is not needed without Browse |
| Card order and search rules | Same |
| Empty states and status notes (three + three) | Same texts, minus "Choose a folder…" (picker) |
| "Work on a new branch" switch and tooltip | Step 3 |
| Branch field, placeholder, prefill, "from X" | Step 3 |
| "Or continue one:" chips with marks and tooltips | Step 3 chips; the tooltip sentence appears under the field when a chip is chosen |
| Validation messages (7) | Same |
| More options: name, tab name, "Open in the background" with tooltips | Step 3; background defaults to on |
| Footer links "Resume a past chat…", "Open an existing worktree…" | Step 1 link; `+` sheet and space sheet |
| Button labels and busy texts | Same |
| Error bar (6 messages) | Same |
| Toast "Creating X" / "Its space opens when the worktree is ready." | Same toast; then the creating row |
| Keys (Enter, arrows, Tab, ⌘O, ⌘B) | **Dropped** (keyboard) |

### 7.16 fork (WIP)

| Desktop information | Phone surface |
|---|---|
| "Fork chat" (tab named "parent ⑂") and "Fork chat → split" | Fork sheet: tab or split, with the name it will get |
| `/fork-msg <message>` | First message field in the fork sheet |
| Toasts: "No Claude chat to fork here", "No session in …", "The fork did not start within 30 s: its message was not sent", "Not a Claude transcript: …", command errors | Same toasts |
| `herdr-fork` messages printed in the chat | Seen in the terminal as on the desktop |
| Lineage blocks in the agent card | Agent sheet blocks 5 and 6 |
| `fork.open` on a lineage link | Tap, with a confirm before resuming |
| `ctrl-b f`, `ctrl-b shift-f` | **Dropped** (keyboard) |

### 7.17 ez-worktree

| Desktop information | Phone surface |
|---|---|
| New: title, explanation (ez / git), field, busy "working…", errors | New worktree sheet (5.4) |
| Open: title with count, filter, rows (branch / "detached", "main checkout", "open" or age, path), empty and not-a-repo texts | Open worktree sheet |
| Remove: title, sentence, two warnings, five blocking messages | Remove confirm sheet |
| Footers with key hints | **Dropped** (keyboard); buttons instead |
| Background-create toast | Same |

### 7.18 Small mods

| Mod | What it shows | Phone |
|---|---|---|
| new-tab | Nothing; opens a tab beside the current one, in the agent's worktree | "New tab here" in the tab sheet; "New agent" on a space |
| popup: pick, pick-repo, new, note | ez's pickers in a floating terminal | New space step 2 (projects), worktree sheets. `note` (ez session note): **dropped**, it is an editor session; open question 6 |
| popup: explain | Raw terminal facts (`hc get --json`: state, status, status_ms, title, cwd, foreground, labels, exit code, reason) | Agent sheet → More → "Details": the same fields as a key / value list with Copy all. It is the only place the raw state is shown, so it is kept |
| popup: read, scrollback | Save or open the screen and history | Terminal screen scrolls its own 5000 lines; "Copy last reply" in the agent sheet. Opening history in `$EDITOR`: **dropped** (keyboard tool) |
| popup: reload | Re-apply dotfiles, toast | **Dropped**: maintenance of the computer's config |
| extrakto | Tokens (word, path, URL, quote, line) from the tab's terminals; insert, copy, open | Long-press terminal text → sheet of URLs, paths and words: Open, Copy, Paste into the prompt (2.7) |
| navigator | Jump list: spaces ("branch ~folder @machine N tabs"), agents ("space · tab · title"), zoxide and root folders, marks, "previous" tag | Search → Open now for spaces and agents with the same subtitles. Folders: New space step 2. Marks and "previous": **dropped** (keyboard-driven list, decision 2); Inbox pins and the phone's back stack cover the need |
| history | Nothing; last tab / last space jumps | **Dropped** (keyboard). Back returns to the previous screen |
| copy-mode | Vim selection over terminal text, status popup | **Dropped** (keyboard). The phone selects text natively |
| easymotion | Keycaps on every target | **Dropped** (keyboard) |
| nvim-aware | Nothing; routes keys | **Dropped** (keyboard). `show_hidden` is covered: hidden panes are listed |
| sizes | Toasts "App N% · terminal Npx" | **Dropped** (keyboard). Terminal text size: pinch on the Terminal screen, kept per phone |
| keybinds | The full key map | **Dropped** (keyboard) |
| group-name | Naming dialog | Name sheet (4.4) |

### 7.19 What the phone has that the desktop does not

Inbox ordering and unseen "done"; pins; quick replies; push; phone-only layout; machine pairing and connection states. All existing, all kept.

---

## 8. Visual tokens

### 8.1 Colors: ofirkai → CSS variables

Replace the GitHub-dark tokens in `styles.css`. Old names are kept where they exist so the change is a value swap.

| Variable | Value | From |
|---|---|---|
| `--bg` | `#080c10` | theme `canvas` |
| `--chrome` | `#050714` | theme `chrome` (tab bar, sheets' scrim base) |
| `--surface` | `#15162a` | theme `surface` (cards, rows) |
| `--surface-2` | `#191b33` | nested cards (surface, one step up) |
| `--raised` | `#0f1124` | sheets |
| `--selected` | `#272942` | theme `selected` |
| `--hover` | `#14364e` | theme `hover` (pressed state) |
| `--border` | `#253b52` | theme `border` |
| `--hair` | `rgba(255,255,255,.07)` | card edges |
| `--text` | `#ffffff` / body `#e9ebf5` | theme `foreground` |
| `--muted` | `#b5b8bb` | theme `muted` |
| `--dim` | `#5c6fae` | theme `dim`; for text use `#7f8fc4` (4.5:1 on surface) |
| `--accent` | `#58a8e1` | theme `accent` |
| `--on-accent` | `#04121d` | |
| `--selection` | `#1c4a6c` | theme `selection` |
| `--working` | `#f8921a` | theme |
| `--blocked` | `#ea417e` | theme |
| `--done` | `#3fb97f` | layout `colors.done` (the check mark) |
| `--done-accent` | `#58cbe1` | theme `done` (the Inbox "Done" heading, unseen marker) |
| `--idle-mark` | `#3fb97f` at 77% | layout `colors.idle` (hollow check) |
| `--idle` | `#9eda26` | theme `idle` (ahead `↑N`, open-PR tint, idle pill) |
| `--space-title` / `-active` | `#8387fb` / `#b07efb` | layout |
| `--agent-title` | `#57a0ff` | layout `agent_title_focused`. The resting `#5773ff` is 4.3:1 on the card and is used only at 15 px semibold or larger |
| `--band` / `--band-line` | `#194ca3` 22% / `#6594e7` 22% | layout `header`, `header_divider` |
| `--active-border` | `#115d97` | layout |
| `--focus-row` | `#052970` 74% | layout `focused_row` |
| `--subagent` / `--shell` | `#e6db74` / `#58cbe1` (resting `#968e4b` / `#398492`) | layout |
| `--connector` | `#5c6fae` | layout |
| `--review` | `#f5c04a` | tree-sidebar default |
| `--prompt` | `#a78bfa` | agent card's prompt bubble |
| `--notify` | `#f8921a` | notify mark |
| `--fresh` | `#8ae234` (edge `#4e9a06`) | theme ansi 10 / ansi 2 |
| `--pr-conflict`, `--pr-changes`, `--pr-fail` | `#f38ba8` | layout pull-requests |
| `--pr-approved`, `--pr-pass` | `#a6e3a1` | |
| `--pr-review` | `#89b4fa` | |
| `--pr-threads` | `#f9e2af` | |
| `--pr-run`, `--pr-queued` | `#f8921a` | |
| `--pr-merged` | `#cba6f7` | |
| `--pr-id` | `#5c6fae` (text: `#7f8fc4`) | |
| `--term-bg`, terminal palette | `#000000`, theme `ansi[0..15]`, cursor `#ffffff`, selection `#1c4a6c` | theme, for xterm |
| Agent brand colors (Search) | claude `#e87b35`, codex `#00a67e`, antigravity `#4285f4`, hermes `#ffbf00`, kimi `#38bdf8` | resume mod |

Status color never stands alone: every status also has its own shape (sand, dot, filled check, hollow check), and every PR signal its own glyph, so the app reads without color.

### 8.2 Type

| Use | Font | Size / weight |
|---|---|---|
| UI text | `--ui`: system UI (SF Pro on iOS), Inter fallback | 15 / 400 body |
| Screen title | UI | 27 / 700 |
| Sheet title | UI | 18 / 650 |
| Space name | UI | 15.5 / 700 (worktree 14.5 / 500) |
| Agent name | UI | 15 / 550 |
| Row line 2 | UI | 12.5 / 400 |
| Section label | UI | 10.5–12 / 700, uppercase, 0.07em |
| Branch, path, ids, counts, commands, the question box, key bar | `--mono`: JetBrains Mono, system mono fallback | 11.5–13 |
| Terminal | mono | 13, as today |
| Status sand, snake | mono (braille block) | 15 / 12 |

The desktop uses one mono font for everything (Nerdwand Mono). The phone uses a UI font for names and sentences because proportional text fits about 30% more characters in 390 px, and keeps mono for anything that is code, a path or a number. Nerd Font glyphs are replaced by inline SVG icons (no icon font to download); the braille frames are plain Unicode.

Text scales with the system text size setting up to 130%; rows grow in height, they do not truncate earlier.

### 8.3 Status marks

| Status | Mark | Motion |
|---|---|---|
| working | Braille "sand": the 45-frame fill and drain from the layout's tab-status glyphs, orange | 80 ms per frame, each row at its own offset |
| blocked | 9 px pink dot | scale and opacity pulse, 1.2 s |
| done (unseen) | Filled circle-check, `#3fb97f` | none |
| idle | Hollow circle-check, `#3fb97f` at 77% | none |
| unknown / plain shell | `›_` in dim | none |
| running subagent | three-dot braille snake, yellow | 160 ms |
| running shell | small spinner, cyan | 1.1 s |
| CI running | clock glyph, orange | opacity 0.35–1 over 1.2 s |
| creating | green dot | opacity 0.3–1 over 0.9 s |

### 8.4 Touch targets and spacing

- Minimum target 44 × 44 pt. Anything drawn smaller (chevrons, `+`, chips, copy marks at 32 px) extends its hit area to 44 with padding or `::after`.
- Agent row min height 52; space header 46; group header drawn 34, hit 44; list item in sheets 48; primary buttons 50; tab bar items 52 plus safe area.
- Two tappable things in one row are at least 8 px apart; a row never has more than three (chips, `+`, chevron).
- Screen padding 12 (tree) or 16 (forms); card radius 14; nested card 12; sheet 22; chips 17; buttons 13.
- Safe areas as today (`env()`); sheets pad the bottom by the home indicator.

### 8.5 Motion

| Thing | Motion | Reduced motion |
|---|---|---|
| Sheet open / close | slide up 220 ms ease-out, scrim fade 140 ms | fade only, 100 ms |
| Fold / unfold | height 160 ms | instant |
| Row moved (tab moved, reorder) | slide 160 ms | instant |
| Drag in Arrange | lifted row scales 1.02 with a shadow; others slide | no scale; others jump |
| Status sand, snake, pulses | as 8.3 | static frame: sand shows `⣶`, blocked dot solid, CI clock solid |
| Blocked card glow | static glow, no animation | same |
| Toast | slide down 180 ms, stays 4 s | fade |
| Haptics | light tick on long-press and on drop; none elsewhere | follows the system setting |

All animation is under `@media (prefers-reduced-motion: no-preference)`; the braille timers do not start otherwise. Nothing flashes faster than 3 times a second.

---

## 9. Open questions

1. **Group edits from the phone.** Decision 3 makes regrouping phone-only. Should the phone also be able to change the computer's groups (New group, Rename, Delete, Move to group), clearly labelled "on the computer"? The spec assumes yes for those four menu items and phone-only for drag in Arrange. If the answer is "never change the PC's groups from the phone", those four leave the sheets.
2. **Minimize.** Same question for Minimize / Restore of a space or group: the spec offers both "Hide on this phone" and "Minimize on the computer". Keep both, or phone-only?
3. **Done color.** The theme says done is cyan `#58cbe1`; the layout draws the done check green `#3fb97f`. The spec uses the green check everywhere and cyan only for the Inbox "Done" heading. Is that the split you want, or should unseen-done be cyan and idle green?
4. **Files and Changes panels.** The desktop layout has a hidden side panel with the shipped `files` and `changes` mods. They are not in the dotfiles mods and are not in this spec. Should the phone get a read-only Changes (diff) view per space? It would be the natural home for the review `5/8` count.
5. **Pull request pushes.** The desktop never notifies about PRs. The spec adds an optional push (checks failed, changes requested, approved, merged), off by default. Wanted at all?
6. **ez session notes** (`popup.note`). Dropped as an editor session. If notes matter on the phone, they need a plain text view; say so.
7. **Fork as a split.** "Split beside it" changes the computer's pane layout from the phone. Keep the choice, or always fork into a new tab?
8. **Agent text off the computer.** The agent sheet reads the last prompt, reply and recap from transcripts through the host, and "Hide agent text" today covers only pushes. Should that switch also blank those blocks in the sheet (for a phone that may be seen by others), or is a separate switch wanted?
9. **Starting an agent from a space's `+`.** The desktop starts the default agent at once; the spec opens a prefilled form with one confirm tap. Prefer the desktop's immediate start?
