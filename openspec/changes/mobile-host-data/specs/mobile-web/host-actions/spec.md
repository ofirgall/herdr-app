# Spec Delta

## Purpose

Lets the phone do the computer-side actions the desktop mods do: make a space (optionally on a new ez branch), start an agent with a first message, fork a Claude chat, resume a past chat, and watch a command. Each is a fixed, checked endpoint on the host, and nothing it makes needs the phone to write the desktop's layout.

## ADDED Requirements

### Requirement: Actions are named endpoints with checked inputs
Each action SHALL be its own `POST` route under `/api/actions/` and take only its own named fields. Unknown fields SHALL be rejected with 400. Each SHALL check its inputs with the shared model's rules: branch names, folders that exist on the machine, and terminals that exist. It SHALL answer errors in the desktop's wording.

#### Scenario: Unknown field
- **WHEN** a request to `POST /api/actions/fork` carries `argv`
- **THEN** the host answers 400 and runs nothing

#### Scenario: Bad branch
- **WHEN** a new-space request has the branch `x y`
- **THEN** the host answers 400 `'x y' is not a valid branch name: no spaces.`

### Requirement: Adoption labels follow the desktop's contract
The host SHALL build adoption labels with the shared model's `adoption` module and SHALL never set `herdr.placed`. `herdr.space` SHALL be a new id (never `adopt:`), or the id of the space already showing that folder; for a new tab, the target terminal's space. `herdr.tab` SHALL always be a new id, so the terminal is a new unselected tab, never a split. The contract is written in `docs/labels.md`, section "Placing a terminal from another client".

#### Scenario: Fork tab
- **WHEN** the host forks `t4`, which is in space `s2`
- **THEN** the new terminal has `herdr.space=s2`, a `herdr.tab` id no tab has, and `herdr.tab.name` from the shared fork naming

### Requirement: New spaces are marked new, never focused
A terminal an action starts with a newly minted `herdr.space` id (new space, resume into a new space, a finished ez create) SHALL also carry `herdr.fresh=phone`, as desktop-adopt-phone-spaces defines it. A terminal that joins an existing space (a reused space id, an agent tab, a fork tab) SHALL NOT carry it. No action SHALL ask the desktop to select a space or tab or to move keyboard focus.

#### Scenario: New space from the phone
- **WHEN** the phone makes a new space in a folder no space shows
- **THEN** its terminal carries `herdr.fresh=phone`, and the desktop shows the space marked new while its selected space, tab and focus stay as they were

#### Scenario: Folder already shown
- **WHEN** the new space request names a folder space `s3` already shows
- **THEN** the terminal joins `s3` as a new tab and carries no `herdr.fresh`

### Requirement: Optional adoption labels carry only what the person chose
The host SHALL set `herdr.space.name` and `herdr.tab.name` only when the person typed a name, except a fork's tab name, which comes from the shared fork naming. It SHALL set `herdr.space.parent` only when the request names a `parent` space.

#### Scenario: ez worktree without a typed name
- **WHEN** the phone makes a worktree from space `s1` and types no name
- **THEN** its terminal has `herdr.space.parent=s1` and no `herdr.space.name`, so the space follows its checkout

### Requirement: Retried actions run once
Every action SHALL take a `requestId` that the phone generates. A second request with the same `requestId` from the same device within 10 minutes SHALL return the first request's result without running the action again.

#### Scenario: Network drop after Create
- **WHEN** the phone sends a new-space request, loses the answer, and sends it again with the same `requestId`
- **THEN** one space is made and both answers name it

### Requirement: The phone never writes the desktop's layout
Actions SHALL start terminals with the core's `terminal.run` and `keep: true`, and SHALL NOT write the `herdr-app` layout doc or `herdr.space-meta`. Each terminal an action starts SHALL carry the adoption labels that desktop-adopt-phone-spaces defines, and each answer that starts a terminal SHALL name its `space` id.

#### Scenario: Desktop running
- **WHEN** the phone makes a new space in `~/code/app`, which no space shows
- **THEN** the host starts one kept terminal there labeled with a new `herdr.space` and `herdr.tab` id, answers `{terminal, space}`, and makes no `doc.set` call

#### Scenario: Folder already has a space
- **WHEN** the phone makes a new space in a folder that space `s3` already shows
- **THEN** the terminal is labeled `herdr.space=s3` with a new tab id, so it arrives as a new tab of `s3`

#### Scenario: Desktop closed
- **WHEN** no desktop app runs
- **THEN** the terminal still runs in the core and the phone can open it; the desktop adopts it when it starts, as #3 specifies

### Requirement: New space
`POST /api/actions/new-space` SHALL take `{requestId, machine, folder, tile, task?, branch?, name?, tab?, parent?}` (`parent`: the space a worktree is made from) and run the plan the shared new-space model makes of it:
- no branch: start the tile's terminal at once;
- a branch that has a space: answer that space;
- a branch with a checkout: start there;
- a new branch: start ez's background create (`ez add` first when needed) and answer `{creating: id}`.

#### Scenario: Plain folder with an agent and a message
- **WHEN** the phone sends folder `~/code/app`, the claude tile and the task "fix the login test"
- **THEN** the host starts the tile's argv with the task in that folder, labeled for adoption as a new space, and answers `{terminal: "t12"}`

#### Scenario: New branch through ez
- **WHEN** the phone sends branch `inbox-swipe` for a registered repo
- **THEN** the host runs `ez --on-create none session new inbox-swipe -r <repo> --json --background` with no `EZ_HERDR_BACKEND`, answers `{creating: "<id>"}`, and streams it in `creates`

#### Scenario: ez configured to open herdr spaces
- **WHEN** the person's ez config has `on_create = "herdr"` and the desktop app is open
- **THEN** the create still runs with `--on-create none`, and the desktop shows exactly one space for the worktree: the one adopted from the host's labeled terminal

#### Scenario: Branch on a remote machine
- **WHEN** a branch is asked for on a remote machine
- **THEN** the host answers 400 "New branches are made on this computer only."

### Requirement: A created worktree gets its space when ready
When a create the host started finishes, the host SHALL start the chosen tile's terminal in the new worktree, with the task, labeled for adoption as a new space. It SHALL then stream the create as `ready` with the terminal's address. A failed create SHALL be streamed as `failed` with ez's last error line. Pending creates SHALL survive a host restart for 24 hours.

#### Scenario: Ready
- **WHEN** ez reports the job done with path `~/worktrees/app/inbox-swipe`
- **THEN** the host starts the agent there and streams `{id, state: "ready", terminal}`

#### Scenario: Host restarted mid-create
- **WHEN** the host restarts while the job runs
- **THEN** after the restart it still starts the terminal when the job finishes

### Requirement: Start an agent in an open space
`POST /api/actions/agent` SHALL take `{requestId, machine, address, tile, task?}`, where `address` is a terminal of the target space. It SHALL start the tile's argv with the task in that terminal's folder, or the space's folder when given. It SHALL label the terminal for adoption as a new tab beside `address`.

#### Scenario: Default agent from a space's plus
- **WHEN** the phone sends the default tile and a task for the space holding `t3`
- **THEN** a new terminal runs the default command with the task, labeled to become a tab in `t3`'s space

### Requirement: Fork a Claude chat as a tab
`POST /api/actions/fork` SHALL take `{requestId, machine, address, message?}` for a local terminal with a Claude transcript. It SHALL start the shared model's fork argv with a new session id, in the parent's folder, labeled for adoption as a new tab beside the parent. It SHALL wait up to 30 s for the fork's transcript label, then answer `{terminal, session}`. It SHALL NOT offer a split.

#### Scenario: Fork with a message
- **WHEN** the phone forks `t4` with the message "try the other approach"
- **THEN** the fork runs as a new tab named after the parent's tab with ` ⑂`, gets the message as its first prompt, and the forks record links it to the parent

#### Scenario: Not a Claude chat
- **WHEN** the terminal has no Claude transcript
- **THEN** the host answers 409 "No Claude chat to fork here"

#### Scenario: Slow start
- **WHEN** no terminal shows the fork's transcript within 30 s
- **THEN** the host answers 504 "The fork did not start within 30 s: its message was not sent", with the terminal address when one was started

### Requirement: Resume a past chat
`POST /api/actions/resume` SHALL take `{requestId, machine, id, folder?}` for a session from a recent fr search on `machine`, and apply the shared resume plan with that machine's terminals and session modes:
- a chat already running there: answer `{machine, focus: terminal}`;
- otherwise: start fr's resume command, wrapped as the desktop does, in the chat's folder (else that machine's home), labeled as a new space; answer `{machine, terminal, space}`.

#### Scenario: Chat already open
- **WHEN** the session runs in `t9`
- **THEN** the answer is `{machine, focus: "t9"}` and nothing starts

#### Scenario: No resume command
- **WHEN** fr gives no resume command for the session
- **THEN** the host answers 409 "fr has no resume command for <agent>"

#### Scenario: Unknown id
- **WHEN** the id is not in the host's recent search results for that machine
- **THEN** the host answers 404 and the phone searches again

### Requirement: A chat resumes on the machine where it lives
Resume SHALL always run on the request's `machine` (this computer or a remote machine), where fr found the chat. A `folder` SHALL exist on that machine under its home and replaces the chat's folder.

#### Scenario: Resume on a remote machine
- **WHEN** the phone resumes a chat that fr found on `devbox`
- **THEN** the host starts the resume command on `devbox` (`terminal.run` with `on: "devbox"`) in the chat's folder there, labeled with a new `herdr.space`, `herdr.tab` and `herdr.fresh=phone`, and the desktop adopts it as a new space of `devbox`

#### Scenario: Resume on another folder of that machine
- **WHEN** the phone resumes a `devbox` chat with `folder: "/home/me/code/other"`, which exists on `devbox`
- **THEN** the terminal starts in that folder on `devbox`

#### Scenario: Folder not on that machine
- **WHEN** the requested `folder` does not exist on the chat's machine, or is outside its home
- **THEN** the host answers 400 and starts nothing

### Requirement: Watch a command
`POST /api/notify/watch` with `{machine, address}` SHALL make the computer report when the command running in that local terminal finishes. It SHALL do this the way the notify mod's shell hook expects: the shared model's sentinel file, and the label `herdr.watch=1` that shared-agent-model defines (written empty on unwatch). `DELETE /api/notify/watch/:machine/:address` SHALL undo it. The stream SHALL list watched terminals in a `watches` event.

#### Scenario: Watch from the phone
- **WHEN** the phone watches local `t14`
- **THEN** the sentinel for `t14` exists, `t14` is marked watched, and the desktop's notify mod would also report its finish

#### Scenario: Remote terminal
- **WHEN** the phone watches `devbox/t2`
- **THEN** the host answers 400 "Watching works for this computer's terminals only."
