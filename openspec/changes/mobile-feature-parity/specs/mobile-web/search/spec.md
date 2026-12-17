# Spec Delta

## Purpose

One search box for "find something that is open now" across machines and "find a chat from before" through fr on every machine, with a chat preview and Resume on the chat's machine, replacing the desktop's picker, navigator and resume mods.

## ADDED Requirements

### Requirement: Open now finds spaces, tabs, terminals and web panes
The Search tab's Open now side SHALL match every word of the query against spaces (name, folder, branch, machine), tabs, terminals (name, program, title, address) and web panes on every connected machine. Each result SHALL show its status mark, name, a subtitle ("branch ~folder @machine N tabs" for a space; "space · tab · title" for an agent) and a kind tag; tapping it SHALL go there.

#### Scenario: Find an agent by title
- **WHEN** the person types "pairing" and an agent's title is "fix pairing race"
- **THEN** that agent is listed with kind "agent" and tapping it opens its terminal

### Requirement: Past chats search fr on every machine
The Past chats side SHALL search past agent conversations on every machine the host can reach, through the host, and show per result: a machine chip naming the chat's machine, agent color bar and name, account, title or "(untitled)", short folder, age, and "● open" when a terminal there runs it, else "N msg", with a snippet when the query has text. It SHALL offer agent chips ("all agents" + one per agent in its color) and account chips when there is more than one account.

#### Scenario: Filter by agent
- **WHEN** the person taps the codex chip
- **THEN** only codex chats are listed

### Requirement: Past chats cover machines one by one
Past chats SHALL offer a machine filter ("all machines" + one chip per machine, each showing that machine's state). Results SHALL appear as each machine answers, without waiting for the slowest one.

#### Scenario: Results from two machines
- **WHEN** the person searches "pairing" and both mbp and vps have matching chats
- **THEN** the list holds both machines' chats, each row with its machine chip

#### Scenario: Filter by machine
- **WHEN** the person taps the vps chip in the machine filter
- **THEN** only chats that live on vps are listed

#### Scenario: Slow machine
- **WHEN** mbp answers at once and vps takes 15 s
- **THEN** mbp's results show at once, the vps chip says "searching…", and vps's results join the list when they arrive

#### Scenario: fr keywords
- **WHEN** the person types `dir:herdr-app -draft pairing`
- **THEN** the query is passed to fr with those keywords and the hint line lists `agent:` `dir:` `date:` `account:` `-term`

### Requirement: Past chats explain why they are unavailable
When fr is not installed (or too old) on a machine, that machine's results SHALL be left out with a visible hint line "fr is not installed on <machine>" (or the host's too-old reason), and the other machines' results SHALL still show. Past chats SHALL be disabled, with that reason, only when no machine has fr or the host is unreachable. A machine that is not connected SHALL say so on its chip. fr's last error line SHALL be shown; an empty result SHALL say "Nothing matches.".

#### Scenario: No fr on one machine
- **WHEN** the host reports fr missing on vps and available on mbp
- **THEN** mbp's chats are listed and a hint line says "fr is not installed on vps"

#### Scenario: No fr anywhere
- **WHEN** the host reports fr missing on every machine
- **THEN** the Past chats switch is disabled and says "fr is not installed on mbp"

### Requirement: Chat preview
Tapping a past chat SHALL open a preview with title, agent, account, machine, full `~` path, local date and time, and the conversation as "you" and agent turns with the search words highlighted and "..." where fr cut text; "No conversation text." when empty. Hide agent text SHALL blank titles, snippets and turns.

#### Scenario: Highlights
- **WHEN** the person opens a chat found with "pairing"
- **THEN** each "pairing" in the turns is highlighted

### Requirement: Resume a past chat
The preview's Resume SHALL open the chat's terminal when a terminal on its machine runs it; otherwise it SHALL ask the host to start fr's resume command in a new space on the machine where the chat lives, in the chat's folder (that machine's home when the folder is gone), and open the new terminal. Copy session id SHALL copy it. Errors SHALL use fr's wording, e.g. "fr has no resume command for kimi".

#### Scenario: Resume a stopped chat
- **WHEN** the person taps Resume on a chat that is not running
- **THEN** a new space starts in its folder, the phone opens its terminal, and the desktop shows the new space

### Requirement: Resumed chats stay on their machine and never take the computer's focus
A resumed chat's space SHALL appear on the computer marked new, without changing the computer's selected space, tab or keyboard focus, and there SHALL be no background or foreground choice. "Resume on…" SHALL offer only folders on the machine where the chat lives.

#### Scenario: Resume a chat from a remote machine
- **WHEN** the person taps Resume on a chat whose machine chip says vps
- **THEN** the new space starts on vps in the chat's folder there, the phone opens its terminal, and the desktop shows it as a new, marked space of vps

#### Scenario: Resume on another folder
- **WHEN** the person picks "Resume on…" for a vps chat
- **THEN** only folders on vps are offered, and the chat resumes in the chosen one on vps

#### Scenario: Already open
- **WHEN** the chat is "● open"
- **THEN** Resume opens that terminal and starts nothing

### Requirement: Today's find box moves to Search
Spaces SHALL no longer have its own find box; Search's Open now SHALL find at least everything the old find box found.

#### Scenario: Find a web pane
- **WHEN** the person searches "5174"
- **THEN** the web pane at 127.0.0.1:5174 is listed and opens on tap
