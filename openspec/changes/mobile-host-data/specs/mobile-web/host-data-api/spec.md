# Spec Delta

## Purpose

Defines how a paired phone gets data and actions from the host service on the computer. It covers who may call the API, how a machine is named, what happens when something is missing, and how the phone stays current through one snapshot and an event stream.

## ADDED Requirements

### Requirement: Every data and action route requires a paired device
Every route this capability adds SHALL require a valid device token as `Authorization: Bearer`. Without one, the route SHALL answer 401 and SHALL NOT run any command or read any file. Revoking a device SHALL end its open event streams at once.

#### Scenario: No token
- **WHEN** a request to `GET /api/data/snapshot` has no bearer token
- **THEN** the host answers 401 and runs no command

#### Scenario: Revoked while streaming
- **WHEN** a device with an open `GET /api/data/events` stream is revoked
- **THEN** the host closes that stream, and the device's next request gets 401

### Requirement: No generic exec or file access
The host SHALL NOT expose an endpoint that runs a phone-supplied command line or reads a phone-supplied file path. The phone SHALL NOT call the core's `machine.exec` or `file.read`. Each endpoint SHALL run only argv that the host builds from core records, its own state, and the shared agent model.

#### Scenario: Path in a request
- **WHEN** a phone sends a peek request naming a transcript path
- **THEN** the host ignores the path and reads only the transcript named by that terminal's `claude.transcript` label

#### Scenario: Shell characters in a branch name
- **WHEN** a new-space request carries the branch `x; rm -rf ~`
- **THEN** the host rejects it with the shared model's branch error and runs nothing

### Requirement: Machines are named as the phone knows them
A request about a terminal or place SHALL name its machine by the machine name the core uses. This computer is its own machine name. A remote machine is a name from the core's `machine.list`. An unknown machine SHALL get 404 with the message `<name> is not a machine this computer knows`.

#### Scenario: Remote place
- **WHEN** the phone asks for git facts of `/srv/app` on machine `devbox`, which `machine.list` lists
- **THEN** the host answers with that place's facts, read on `devbox` through this computer's core

#### Scenario: Unknown machine
- **WHEN** the phone names machine `nope`
- **THEN** the host answers 404 and runs nothing

### Requirement: Missing parts degrade per feature, not per host
When ez, fr, gh or git is missing, or a remote machine is unreachable, only the affected endpoints SHALL answer 503 with `{error, unavailable: "<tool>"}`. Every other endpoint SHALL keep working. The snapshot SHALL list each tool as available or not, with a reason, and SHALL check again at most every 5 minutes.

#### Scenario: fr not installed
- **WHEN** fr is not on the computer and the phone searches past chats
- **THEN** the search answers 503 with `unavailable: "fr"` and a sentence saying fr is not installed, and peeks and git facts still answer

#### Scenario: fr missing on one remote machine
- **WHEN** fr is installed on the computer but not on machine `devbox`, and the phone searches past chats on both
- **THEN** the computer's search answers with results, `devbox`'s answers 503 with `unavailable: "fr"`, `machine: "devbox"` and the install hint, and the snapshot's `machineTools.devbox.fr` says fr is missing

#### Scenario: Core down
- **WHEN** the host's core connection is down
- **THEN** endpoints that need terminal records answer 503 `herdr-core is not connected`, and fr search still answers

### Requirement: The snapshot lists the actions this host serves
The snapshot SHALL carry `actions`, the names of the action routes this host serves (`new-space`, `agent`, `fork`, `resume`, `watch`), and `tools`, one entry per tool (ez, fr, gh, git) with `ok`, `state` (`available`, `missing`, `too-old` or `broken`), `reason`, and the `version` and `minimum` when known. ez and fr entries SHALL be the shared model's detection result. An action that is not built SHALL NOT be listed; a later change adds its name.

#### Scenario: Phone decides what to offer
- **WHEN** a phone reads a snapshot whose `actions` has no `worktree-remove`
- **THEN** it offers no Remove worktree, and a future host that lists it makes the phone offer it without a phone update

#### Scenario: fr too old
- **WHEN** fr 2.9.0 is installed
- **THEN** `tools.fr` is `{ok: false, state: "too-old", version: "2.9.0", minimum: "2.17.0", reason}` with the shared model's hint as `reason`

### Requirement: The snapshot lists fr per machine
The snapshot SHALL carry `machineTools`, one entry per machine past-chat search can cover (this computer and every machine of `machine.list`), with `reachable` and that machine's fr detection result in the shape of `tools`, or `fr: null` while the machine is unreachable.

#### Scenario: Remote machine without fr
- **WHEN** fr is missing on machine `devbox`
- **THEN** `machineTools.devbox` is `{reachable: true, fr: {ok: false, state: "missing", reason}}`

### Requirement: Remote machines get what the desktop shows for them
For a terminal on a remote machine, agent insight SHALL be unavailable, as the desktop shows only the title and footer for one. Git facts for remote places SHALL be read through the core with the machine named. Past-chat search, chat preview and resume SHALL work on remote machines too, by running fr and reading that machine's session data through the core with the machine named, using fr as detected on that machine. ez and the actions that need it SHALL work on this computer only.

#### Scenario: Peek of a remote agent
- **WHEN** the phone asks for the peek of `devbox/t3`
- **THEN** the host answers 200 with `{available: false, reason: "remote"}`

#### Scenario: Past chats on a remote machine
- **WHEN** the phone searches past chats on `devbox`, where fr is installed
- **THEN** the host runs fr on `devbox` through this computer's core (`machine.exec` with `on: "devbox"`) and answers `devbox`'s sessions, each tagged `machine: "devbox"`

### Requirement: One snapshot and one event stream keep the phone current
`GET /api/data/snapshot` SHALL return every streamed fact the host holds, with a `seq`. `GET /api/data/events` SHALL stream as `text/event-stream`, starting with a full `snapshot` event, then change events with increasing `seq`. A comment line SHALL be sent at least every 25 s.

#### Scenario: Reconnect after the app was in the background
- **WHEN** the phone opens the stream again after a drop
- **THEN** the first event is a full `snapshot`, so the phone needs no replay of missed events

#### Scenario: Token in a header
- **WHEN** the phone reads the stream with `fetch` and `Authorization: Bearer`
- **THEN** the stream works, and no token appears in the URL

### Requirement: Streamed facts are summaries; full text is fetched on demand
The stream SHALL carry per-agent summaries without prompt, reply or recap text:
- title, model and context;
- branch and folder;
- subagent and shell lists;
- lineage counts.

It SHALL also carry per-place git facts, running ez creates, host-started creates, watched terminals, and tool availability. Prompt, reply and recap text SHALL be served only by the per-agent peek endpoint.

#### Scenario: Sheet opened
- **WHEN** the phone opens an agent sheet
- **THEN** it fetches `GET /api/agents/:machine/:address/peek` for the text, and the stream never carried that text

### Requirement: Responses are bounded
Every response SHALL be bounded: text fields cut to fixed limits, lists capped with a `more` count, and a whole snapshot under 1 MiB. Request bodies stay under the host's existing 64 KiB limit.

#### Scenario: Huge reply
- **WHEN** an agent's last reply is 200 KB
- **THEN** the peek carries at most the first 8,000 characters of the plain text and `truncated: true`

### Requirement: Facts are cached and refreshed on change
The host SHALL cache each fact and SHALL refresh it when its source changes:
- terminal events: turn, status, cwd, labels;
- file or folder changes it watches;
- otherwise a fixed interval of at most 60 s.

Requests within the refresh interval SHALL be served from the cache, and concurrent requests for one fact SHALL share one read.

#### Scenario: Two phones open one sheet
- **WHEN** two devices request the same peek within one second
- **THEN** the host reads the transcript once
