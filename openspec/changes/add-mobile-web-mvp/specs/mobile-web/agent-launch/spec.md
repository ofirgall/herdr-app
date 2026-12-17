# Spec Delta

## Purpose

Lets a person start a new coding agent on a machine from the phone, in a folder they pick, optionally with a first prompt, and land in its terminal.

## ADDED Requirements

### Requirement: New agent asks for machine, folder and agent
The New agent screen SHALL ask for a connected machine, a space on it, a folder, and an agent program (claude, codex or pi). The folder SHALL default to the chosen space's folder. Recent folders on that machine SHALL be offered as one-tap choices. An optional first prompt is passed to the agent as its first argument.

#### Scenario: Recent folders
- **WHEN** a person opens New agent after starting agents in ~/code/api and ~/code/web
- **THEN** both folders are offered as one-tap choices, and the folder field starts as the chosen space's folder

### Requirement: On a host-paired phone, machines come from the host's core
When the phone is paired with a host computer, the machine choice SHALL list the machines from the core's `machine.list` (this computer and the machines it forwards to), not separate connections. Start SHALL then call `terminal.run` with `on: "<machine name>"` through the host computer's core. Hand-added machines keep their own direct connection.

#### Scenario: Pick a forwarded machine
- **WHEN** a host-paired phone opens New agent and picks vps, which the host's core lists
- **THEN** the agent starts with `terminal.run {on: "vps"}` over the one connection to the host computer, and appears in the inbox as `vps/tN`

### Requirement: Only installed agents can be chosen
For the chosen machine, the app SHALL check which agent programs are installed, in the user's login shell, and SHALL disable the ones that are missing.

#### Scenario: codex not installed
- **WHEN** codex is not on the machine's PATH
- **THEN** the codex choice is disabled and marked "not installed"

### Requirement: Starting runs the agent in a core terminal
Start SHALL call `terminal.run` on the chosen machine with the agent in the user's login shell, the chosen folder, `keep` on, the phone's terminal size, and the labels `herdr.seen=0` and `herdr.space=<chosen space id>`. The desktop then adopts it as a new tab in that space, as it does for other labeled terminals. It SHALL then open the new terminal on the Terminal screen.

#### Scenario: Start claude
- **WHEN** a person picks vps, ~/code/api and claude, and taps Start agent
- **THEN** claude starts in ~/code/api on vps, the phone shows its terminal, and it appears in the inbox and in the desktop's agents

#### Scenario: Folder missing
- **WHEN** the chosen folder does not exist on the machine
- **THEN** the app shows the core's error and stays on New agent with the fields kept

### Requirement: The agent keeps running after the phone leaves
An agent started from the phone SHALL keep running when the phone disconnects, sleeps or closes the app.

#### Scenario: Close the app
- **WHEN** a person starts an agent and then closes the app
- **THEN** the agent is still running, and reopening the app shows it in the inbox
