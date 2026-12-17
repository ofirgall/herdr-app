# Spec Delta

## Purpose

Lets a paired phone read and drive an agent's Claude conversation through the host, which reaches each machine's markdown viewer daemon on that machine's loopback and forwards only its session data.

## ADDED Requirements

### Requirement: The host finds each machine's viewer daemon
For each machine the phone knows, the host SHALL find the viewer daemon by running `mdp daemon --ensure`. On this computer it runs locally. On a remote machine it runs through the machine's own transport, as web panes do. The host SHALL keep the port, token and protocol version it got, and run discovery again after a refused connection or an authorization error.

#### Scenario: Remote machine
- **WHEN** the phone opens a conversation of an agent on `devbox`, where `mdp` is installed
- **THEN** the host runs `mdp daemon --ensure` on `devbox` and forwards to that daemon over the tunnel

#### Scenario: Daemon restarted
- **WHEN** the daemon on this computer restarts on a new port
- **THEN** the next proxied request fails once inside the host, discovery runs again, and the phone's request succeeds

### Requirement: Missing mdp degrades per machine
A machine without `mdp` on its `PATH`, or whose daemon can't be reached, SHALL have no conversations. The snapshot's tools SHALL say what is missing, with an install hint, and other machines SHALL be unaffected.

#### Scenario: mdp missing on one machine
- **WHEN** `mdp` is not installed on `devbox` but is on this computer
- **THEN** agents on this computer have conversations, agents on `devbox` open their terminals, and the tools report "mdp missing on devbox"

### Requirement: Agents map to sessions from core records
The host SHALL map an agent terminal to its Claude session id from the terminal's public `session` field when the core provides one, else from the base name of its `claude.transcript` label. It SHALL ignore any session id or path the phone sends.

#### Scenario: Session field present
- **WHEN** a terminal's record carries `session {agent: "claude", id: "abc"}`
- **THEN** its conversation is session `abc` on that machine's daemon

#### Scenario: Phone names another session
- **WHEN** a phone requests the conversation of `mac/t3` and adds a different session id to the request
- **THEN** the host serves t3's own session and ignores the added id

### Requirement: The snapshot says which agents have a conversation
Each agent in the snapshot and its events SHALL carry `conversation: {available: true}` or `{available: false, reason}`. The reason SHALL be one of `not-claude`, `no-session`, `no-mdp` or `unreachable`. The availability SHALL change within 5 seconds of its cause changing.

#### Scenario: Claude agent on a machine with mdp
- **WHEN** a Claude agent with a session runs on this computer and the daemon answers
- **THEN** its snapshot entry has `conversation: {available: true}`

### Requirement: Only the daemon's session data routes are forwarded
The host SHALL forward only the daemon's routes for one mapped session:
- the index;
- turns;
- blobs;
- edited-file content;
- the event stream;
- draft read, write and send;
- ask answers.

It SHALL add the daemon's token itself. It SHALL NOT forward the daemon's pages, other sessions, document routes or the ingest socket, and the token SHALL NOT reach the phone.

#### Scenario: Page route
- **WHEN** a phone requests the daemon's `/s/<id>` page through the proxy
- **THEN** the host answers 404 and contacts no daemon

#### Scenario: Token stays on the computer
- **WHEN** any proxied response is returned to the phone
- **THEN** no header or body carries the daemon's token

### Requirement: Event streams pass through live
The host SHALL stream the daemon's session event stream to the phone without buffering whole responses. It SHALL pass catch-up requests (`since`) through, and close the upstream stream when the phone disconnects.

#### Scenario: Live answer
- **WHEN** Claude writes a long answer while the phone shows the conversation
- **THEN** the phone receives each live update within 1 second of the daemon sending it

#### Scenario: Phone leaves
- **WHEN** the phone closes the conversation screen
- **THEN** the host closes its upstream event stream within 5 seconds

### Requirement: The host follows asks on every machine
While it runs, the host SHALL follow each reachable machine's all-sessions ask stream. It SHALL know, for each agent, its open asks with their kind and a short summary (the first question and its options, the tool asked about, or "plan ready"), and drop them when they close.

#### Scenario: Question on a remote machine
- **WHEN** Claude on `devbox` asks a question and no page is open anywhere
- **THEN** the host knows the agent's open ask within 2 seconds

### Requirement: Proxied writes follow the host's request rules
Draft writes, sends and ask answers through the proxy SHALL require a paired device, keep the host's request size limit, and take a `requestId`, so that a retry within 10 minutes returns the first answer instead of sending twice.

#### Scenario: Retried send
- **WHEN** the phone resends a draft send with the same `requestId` after a dropped connection
- **THEN** the prompt is sent to the agent once, and both requests get the same answer
