# Spec Delta

## Purpose

The phone app's frame: its colors, its five-slot tab bar, the machine chip that replaces the Machines tab, bottom sheets, toasts, status marks and the gesture rules every screen follows, so each screen conveys the desktop's information the same way.

## ADDED Requirements

### Requirement: The app uses the ofirkai palette
The app SHALL draw with the ofirkai theme's colors (canvas `#080c10`, surface `#15162a`, border `#253b52`, accent `#58a8e1`, working `#f8921a`, blocked `#ea417e`, idle `#9eda26`) and the user's layout colors (space title `#8387fb`, agent title `#57a0ff`, subagent `#e6db74`, shell `#58cbe1`). The done check SHALL be green `#3fb97f` on every screen. Terminals SHALL use the theme's 16 ANSI colors, black background and `#1c4a6c` selection.

#### Scenario: Done is green everywhere
- **WHEN** an agent is done and unseen
- **THEN** its filled check is `#3fb97f` in Inbox, Spaces, the Space screen and the agent sheet

#### Scenario: Terminal colors
- **WHEN** a terminal prints ANSI color 10
- **THEN** the phone shows it as `#8ae234`

### Requirement: Every status has its own shape
Status marks SHALL differ by shape, not only color: working is an animated braille "sand" glyph, needs-you a pulsing dot, done a filled check, idle a hollow check, a plain terminal `›_`. Each mark SHALL carry an accessible label. With reduced motion, marks SHALL be static (sand shows `⣶`, the dot is solid).

#### Scenario: Reduced motion
- **WHEN** the phone asks for reduced motion and an agent is working
- **THEN** its mark is the static `⣶` glyph and no animation timer runs

### Requirement: The tab bar has five slots
Top-level screens SHALL show a tab bar with Inbox (with a badge counting needs-you agents), Spaces, a center `+`, Pull requests and Search. Machines SHALL NOT be a tab. Inbox SHALL stay the landing screen.

#### Scenario: Badge
- **WHEN** two agents need the person
- **THEN** the Inbox tab shows a badge "2"

#### Scenario: Plus opens a sheet
- **WHEN** the person taps `+`
- **THEN** the New sheet opens over the current screen and the route does not change

### Requirement: A machine chip shows connection state on every top-level screen
Every top-level header SHALL carry a machine chip: the machine's name when there is one, else "N machines", with a dot that is green when all are connected, orange when any is connecting or reconnecting, pink when any is unreachable or failing. Tapping it SHALL open Machines.

#### Scenario: One machine reconnecting
- **WHEN** two machines are stored and one is reconnecting
- **THEN** every top-level header shows "2 machines" with an orange dot, and tapping it opens Machines

### Requirement: Machines shows each machine's counts
Each machine card on Machines SHALL show "N spaces · N agents · N blocked" for that machine, omitting the blocked part at zero.

#### Scenario: Counts
- **WHEN** mbp has 5 spaces and 7 agents, one blocked
- **THEN** its card shows "5 spaces · 7 agents · 1 blocked"

### Requirement: Old links keep working
The routes `#/`, `#/t/<machine>/<address>`, `#/w/<machine>/<block>`, `#/spaces`, `#/new`, `#/machines`, `#/machines/add`, `#/pair`, `#/welcome` and `#/settings` SHALL keep opening the same screens, so notifications sent by an older host still open.

#### Scenario: Old notification
- **WHEN** a notification carrying `#/t/mbp/t7` is tapped
- **THEN** the Terminal screen of t7 on mbp opens

### Requirement: Long-press and the more button open a row's sheet
Long-pressing a row for 500 ms SHALL open that row's sheet (with a haptic tick where supported), and SHALL NOT also activate the row. Rows with no other right-side control SHALL have a `⋯` button that opens the same sheet. Tapping a chevron SHALL only fold or unfold. Long-press SHALL never start a drag.

#### Scenario: Long-press an agent row
- **WHEN** the person presses an agent row for 500 ms and releases
- **THEN** the agent sheet opens and the Terminal screen does not

### Requirement: Sheets behave alike
A sheet SHALL open at the height of its content up to 92% of the screen, scroll inside, show a grabber, and close on swipe down, scrim tap, or Escape. Copyable values (branch, folder, name, terminal id) SHALL copy on tap and show a "Copied" toast.

#### Scenario: Copy a branch
- **WHEN** the person taps the branch in an agent sheet
- **THEN** the branch is on the clipboard and a "Copied" toast shows

### Requirement: Toasts report results without blocking
Results of actions SHALL show as a toast at the top for 4 s with at most one action button; error toasts SHALL stay until dismissed. Toasts SHALL be announced (`polite`, errors `assertive`). Anything that must not be missed SHALL also appear as an Inbox row.

#### Scenario: Error toast
- **WHEN** a fork fails with "No Claude chat to fork here"
- **THEN** a toast with that text stays until the person dismisses it

### Requirement: Host-only features degrade quietly
When the paired host does not answer, or a machine is not reached through a paired host, features that need the host (transcript text, git state, ez, fr, phone actions that run on the computer) SHALL be absent or disabled with a one-line reason; everything read from the core SHALL keep working, and no screen SHALL show an error page for it.

#### Scenario: Host down
- **WHEN** the host service stops while the core stays reachable
- **THEN** Spaces still shows the tree, agents and PR tokens, the agent sheet shows "Agent text needs your computer's Herdr host" in place of the transcript blocks, and Past chats is disabled with a reason

#### Scenario: Hand-added machine
- **WHEN** a machine was added by hand (no host)
- **THEN** its spaces render from its layout and its actions that need a host are not offered

### Requirement: Information parity with the desktop mods
For every row of the parity matrix in `ux-spec.md` section 7 that is not marked Dropped (and as amended by design.md D1: no PC group edits, no fork split, no diff view, no PR pushes, no ez notes), the phone SHALL show the same information on the surface the matrix names. Rows marked Dropped SHALL have no phone surface.

#### Scenario: Parity review
- **WHEN** the parity checklist in tasks.md is walked on a real phone against the desktop with the same machine
- **THEN** every non-dropped item is found on its named phone surface
