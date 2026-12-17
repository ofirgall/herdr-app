# Spec Delta

## Purpose

Gives the phone the project facts the desktop gets from git, ez and fr on the computer: each place's branch and ahead/behind, ez projects, branches and background create jobs, the new-space choices, and past-chat search.

## ADDED Requirements

### Requirement: Git facts per place
For every folder that is a space folder in a machine's layout, or a live terminal's cwd, the host SHALL keep and stream a `place` event. The event SHALL carry `{machine, folder, repo, top, branch, ahead, behind, linked}`, or `{machine, folder, git: null}` when the folder is not in a repository. It SHALL use only ref reads: no status scan and no fetch.

#### Scenario: Worktree space
- **WHEN** a space's folder is a linked worktree on branch `mobile-tree`, 2 ahead and 1 behind its upstream
- **THEN** its place event has `branch: "mobile-tree"`, `ahead: 2`, `behind: 1`, `linked: true`, and the main repository as `repo`

#### Scenario: Detached head
- **WHEN** the checkout has no branch
- **THEN** `branch` is `"(detached)"`

#### Scenario: Unsure answer
- **WHEN** git fails for a reason other than "not a git repository" (the machine is away)
- **THEN** the host keeps the last facts and tries again later, instead of reporting `git: null`

### Requirement: Git facts follow changes
The host SHALL refresh a local place within 5 s of a change in its repository's git folder, and every place at least every 60 s while any device has an event stream open. It SHALL stop refreshing places that no space or terminal uses any more.

#### Scenario: Commit made
- **WHEN** an agent commits in a local worktree
- **THEN** within 5 s the place event shows the new ahead count

### Requirement: ez projects and branches
- `GET /api/projects` SHALL return ez's repos, most recently used first, and its workspaces, as the shared model parses them.
- `GET /api/projects/branches?repo=<id>` SHALL return up to the shared model's limit of recent branches, each marked open, has-a-folder, or on-origin.

Both SHALL work on this computer only.

#### Scenario: Projects listed
- **WHEN** ez lists three repos
- **THEN** the answer has those three in ez's order, with name, path, branch, default branch and session count

#### Scenario: ez missing
- **WHEN** ez is not installed
- **THEN** both answer 503 with `unavailable: "ez"`

### Requirement: Checkouts of a repository
`GET /api/worktrees?machine=&folder=` SHALL return every checkout of the repository holding `folder` as `{path, branch, main, locked, lastCommitAt, space}`, main checkout first, read with `git worktree list` on that machine. `branch` SHALL be null for a detached head and `space` the space that shows the checkout (the shared model's rule), else null. At most 50 SHALL be listed, with a `more` count.

#### Scenario: Repo with two worktrees
- **WHEN** the phone asks for the checkouts of `~/code/app`, which has worktrees `fix-a` (shown by space `s7`) and `fix-b` (no space)
- **THEN** the answer lists the main checkout first, then `fix-a` with `space: "s7"` and `fix-b` with `space: null`, each with its last-commit time

#### Scenario: Not a repository
- **WHEN** the folder is not in git
- **THEN** the answer is `{repo: null, worktrees: []}`

### Requirement: New-space options
`GET /api/new-space/options?machine=<m>` SHALL return the tiles and the project cards the desktop dialog would show for that machine:
- tiles: the `on_new_space` default from the desktop's `settings.json`, Terminal, and the other installed agents, each saying whether it takes a first message;
- cards: as the shared model merges ez repos, open spaces and recent folders;
- `suggestedBranch`.

#### Scenario: Default tile
- **WHEN** `settings.json` sets `on_new_space` to a claude command line
- **THEN** the first tile is that command, tagged default, and it takes a first message

#### Scenario: Remote machine
- **WHEN** the machine is a remote one
- **THEN** cards come from that machine's open spaces only, with `ez: false`

### Requirement: ez create jobs are streamed
The host SHALL watch ez's jobs folder and also poll it every 60 s, and SHALL stream `jobs` with each running create job: `{id, name, repoPath, stage}`. Each create job that finishes or fails after the host first looked SHALL be streamed once as a `job-done` or `job-failed` event. A failed job SHALL include its error, and its log path when it has one.

#### Scenario: Background create
- **WHEN** `ez session new … --background` is running a create job
- **THEN** the stream lists it in `jobs` with its stage until it ends

#### Scenario: Jobs that ended before the host started
- **WHEN** the host starts and ez already has finished jobs
- **THEN** none of them is reported as `job-done` or `job-failed`

### Requirement: Past-chat search through fr
`GET /api/chats?machine=&q=&agent=&account=&offset=` SHALL return a ranked page of fr sessions on `machine` (this computer when absent), at most 150, parsed by the shared model. Each result SHALL carry:
- `machine`, id, agent, account label, title, directory, message count and time;
- a snippet when `q` has text;
- `terminal`: the address of a terminal on that machine already running that chat, or null.

Each machine's fr index SHALL be refreshed at most once a minute.

#### Scenario: Query with keywords
- **WHEN** the phone searches `dir:herdr agent:claude pairing`
- **THEN** the host passes the text to fr unchanged as one argument, and returns its ranked sessions with snippets

#### Scenario: Chat already open
- **WHEN** a result's session runs in local terminal `t9`
- **THEN** that result has `terminal: "t9"`

### Requirement: fr runs on the machine searched
fr SHALL run on the searched machine: through the host's runner for this computer, through the core's `machine.exec` with `on` for a remote machine, using the fr path detected on that machine. A machine where fr is missing, too old or broken SHALL answer 503 `unavailable: "fr"` with that machine's hint; an unreachable one 503 `unavailable: "machine"`. Searching one machine SHALL never wait for another.

#### Scenario: Remote machine
- **WHEN** the phone searches `pairing` on machine `devbox`
- **THEN** the host runs fr on `devbox` through the core and answers `devbox`'s sessions with `machine: "devbox"`, and `terminal` names only `devbox`'s terminals

#### Scenario: Slow machine
- **WHEN** the phone searches the computer and `devbox` at once and `devbox` takes 15 s
- **THEN** the computer's answer arrives without waiting for `devbox`'s

### Requirement: Past-chat preview
`GET /api/chats/:machine/:id?q=&agent=&account=&offset=` SHALL return one session's conversation as the resume picker shows it: `{machine, id, title, agent, account, directory, at, turns, truncated}`, `turns` being fr's snippet split by the shared model into `{role, text}`. The host SHALL rerun the search on that machine with a limit of one at `offset`, and SHALL answer 404 when the id is not in its recent results for that machine or fr returns another session there.

#### Scenario: Preview of a found chat
- **WHEN** the phone opens the third result of the search "pairing"
- **THEN** the host runs fr once for that row with a snippet and answers its turns, with "..." kept where fr cut text

#### Scenario: Preview of a remote chat
- **WHEN** the phone opens a result tagged `machine: "devbox"`
- **THEN** the host runs fr on `devbox` for that row and answers its turns

#### Scenario: Results changed
- **WHEN** fr now returns another session at that offset
- **THEN** the host answers 404 and the phone searches again
