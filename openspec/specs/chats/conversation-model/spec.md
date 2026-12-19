# chats/conversation-model Specification

## Purpose

Defines what a conversation is in Herdr and how the desktop and the phone build
the same list of conversations from running agents and session history.

## Requirements

### Requirement: A conversation is a session on a machine
A conversation SHALL be identified by machine, agent and session id. A running terminal belongs to the conversation in its `session` field. A closed conversation is an fr session that no running terminal on that machine carries.

#### Scenario: Live and closed are one row
- **WHEN** terminal t5 on mac-studio has session `claude:abc` and fr on mac-studio lists session `abc`
- **THEN** the list has one conversation `abc`, shown as running

#### Scenario: Live terminal without a session
- **WHEN** an agent terminal has no `session` (an agent without an integration)
- **THEN** it is listed as a running conversation keyed by its terminal, with no history, no pin, group override or nesting, and it leaves the list when it closes

### Requirement: Closed conversations window
Closed conversations SHALL come from fr on each machine: those with a last turn in the past 14 days. In repo and user-group cards they SHALL start hidden behind a "Show N more" row (N is all of them), and each "Show more" SHALL reveal 10 more, newest first; running conversations are always shown. A pinned closed conversation SHALL still show in Pinned and an archived one in Archived. No agent, folder or temporary location SHALL be filtered out.

#### Scenario: Busy repo
- **WHEN** a repo group has a running conversation and 25 closed conversations from the last 14 days
- **THEN** its card shows only the running one and "Show 25 more"; the first "Show more" reveals the 10 newest, leaving "Show 15 more"

#### Scenario: User group with only closed conversations
- **WHEN** a user group has only closed conversations
- **THEN** its card is still drawn, with "Show N more" and no conversations until it is clicked

#### Scenario: Pinned closed conversation
- **WHEN** a closed conversation is pinned
- **THEN** it shows in Pinned without any "Show more"

#### Scenario: Scratch folders
- **WHEN** fr lists a session started in a temporary folder
- **THEN** it appears in the group for that folder like any other

### Requirement: Show less
While any closed conversations are revealed in a card, the card SHALL end with a "Show less" row that hides them all again.

#### Scenario: Hide revealed chats
- **WHEN** the user has revealed 20 closed conversations in a card and clicks "Show less"
- **THEN** the card shows only its running conversations and "Show 25 more", and no "Show less"

#### Scenario: Nothing revealed
- **WHEN** a card shows no closed conversations
- **THEN** it has no "Show less" row

### Requirement: Automatic repo groups
Each conversation SHALL belong to an automatic group for its repo on its machine, unless the conversation document puts it (or its root) in a user group. Worktrees of a repo SHALL share the repo's group, including folders that no longer exist. An automatic repo card SHALL be drawn only while the group has at least one running conversation.

#### Scenario: Worktree chat
- **WHEN** a conversation's folder is `~/workspace/work/.ez/drift/scale-issues` or `~/workspace/work/drift/.claude/worktrees/x`
- **THEN** it is in the `drift` group with the main checkout's conversations

#### Scenario: Not a repo
- **WHEN** a conversation's folder is not inside a git repo
- **THEN** its group is that folder

#### Scenario: Repo with only closed conversations
- **WHEN** an automatic repo group has no running conversation
- **THEN** its card is not drawn (its closed conversations are found through search); user groups, Pinned and Archived are unaffected

### Requirement: Nesting
A fork SHALL be listed under the conversation it was forked from. A manual parent in the conversation document SHALL override that, and a `root` mark SHALL detach the conversation. A child SHALL always appear in its root's group, and nesting SHALL never form a cycle.

#### Scenario: Fork
- **WHEN** conversation b was forked from a (fork lineage)
- **THEN** b is drawn under a

#### Scenario: Manual nest wins
- **WHEN** the document sets c's parent to a, and c is a fork of b
- **THEN** c is drawn under a

### Requirement: Order
Pinned conversations SHALL leave their group for the machine's Pinned card, in pin order (oldest pin first). Within a group, conversations SHALL follow the group's manual order when it has one, then the rest by most recent turn.

#### Scenario: Manual order
- **WHEN** the user drags x above y in a group
- **THEN** both clients show x above y until either is moved again

### Requirement: Card order
The list SHALL show, per machine: Pinned, then groups in the document's order, then automatic groups that are not in the document by most recent activity, then Archived (folded, with a count).

#### Scenario: New repo
- **WHEN** a conversation starts in a repo never seen before
- **THEN** a card for that repo appears after the ordered groups

### Requirement: Index for running conversations
Running conversations SHALL be numbered 1 to 10 in list order (Pinned first, top to bottom; folded cards still count), and those numbers SHALL be the targets of `tree-sidebar.agent-N` while the Chats view is shown. Closed conversations SHALL get no number.

#### Scenario: Jump
- **WHEN** the Chats view is shown and the user presses ctrl+3
- **THEN** the third running conversation's terminal is focused

### Requirement: Archive visibility
An archived conversation SHALL be listed only under Archived. A conversation that is running SHALL be listed in its group even when marked archived.

#### Scenario: Archived chat resumed elsewhere
- **WHEN** an archived conversation is resumed from a terminal
- **THEN** it shows in its group as running

### Requirement: Offline machines
When a machine is unreachable, its conversations SHALL be shown from the last list received, greyed, marked offline, without numbers and without open or resume actions.

#### Scenario: Laptop asleep
- **WHEN** mb-air stops answering
- **THEN** its cards stay with an "offline" mark and their rows cannot be opened until it returns

### Requirement: One model for both clients
The list SHALL be computed by one shared pure function from the same inputs on the desktop and the phone, so that both show the same conversations, groups, nesting, order and numbers for the same data.

#### Scenario: Same input, same rows
- **WHEN** the shared function gets the same terminals, fr sessions, lineage and document on both clients
- **THEN** it returns identical rows

### Requirement: Card strip
The shared model SHALL give, for a focused running chat, the card that holds its row and that card's strip: its running, online chats in row order with their index, title, status, terminal and whether their folder is a worktree of the card's repo. It SHALL give no strip when the focused terminal runs no listed chat. Desktop and phone SHALL use this one computation.

#### Scenario: Same members on both clients
- **WHEN** the desktop and the phone read the same machines' data with the same chat focused
- **THEN** both strips list the same chats in the same order with the same numbers

#### Scenario: Pinned chat
- **WHEN** the focused chat is pinned
- **THEN** its card is Pinned and the strip is Pinned's running chats
