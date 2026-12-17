# chats/conversation-doc Specification

## Purpose

Defines the shared `herdr.conversations` document that holds how a user has
organised their conversations, and how the desktop and the phone read and write it.

## Requirements

### Requirement: One document per machine
Each machine's herdr-core SHALL hold a `herdr.conversations` document for that machine's conversations. Clients SHALL read and write another machine's document through its core. A group SHALL only contain conversations of its own machine.

#### Scenario: Remote machine
- **WHEN** the phone pins a conversation that runs on build-box
- **THEN** build-box's `herdr.conversations` changes and mac-studio's does not

### Requirement: Document contents
The document SHALL have a schema version `v`, a `chats` map keyed `<agent>:<session id>` with optional `group`, `parent`, `root`, `pinned` (ms), `archived` (ms), `title` and `order`, and a `groups` list in drawn order. Each group has `id`, `name`, and an optional `minimized`. User groups have ids `g-…`; an automatic group appears only when it is minimized, ordered or hidden.

#### Scenario: Empty entry removed
- **WHEN** the last field of a chat entry is cleared (unpin of a chat with nothing else set)
- **THEN** the entry is removed from `chats`

#### Scenario: Unknown group
- **WHEN** a chat's `group` names no group in `groups`
- **THEN** readers treat it as in its automatic group

### Requirement: Safe concurrent writes
Every write SHALL be a compare-and-set on the version read, retried up to 3 times on conflict with the change re-applied to the new value, and SHALL keep fields it does not know. A client SHALL NOT write a document whose `v` is higher than it understands.

#### Scenario: Desktop and phone at once
- **WHEN** the desktop renames a group while the phone pins a chat
- **THEN** both changes are in the document afterwards

#### Scenario: Newer schema
- **WHEN** the document has `v: 2` and the client knows `v: 1`
- **THEN** the client shows the document but refuses changes with a message to update Herdr

### Requirement: The phone writes shared documents
The phone app SHALL write `herdr.conversations` under the same rules as the desktop. The shared-documents guide SHALL state which documents the phone writes.

#### Scenario: Group made on the phone
- **WHEN** the user creates a group on the phone and moves a chat into it
- **THEN** the desktop's Chats view shows that group with that chat

### Requirement: Renaming an automatic group makes it yours
Renaming an automatic repo group SHALL create a user group with that name holding the repo's current root conversations. New conversations from that repo SHALL then go to a fresh automatic group.

#### Scenario: Rename drift
- **WHEN** the user renames the automatic `drift` group to "Auth work"
- **THEN** "Auth work" holds the chats that were in `drift`, and the next new drift chat appears in a new `drift` card

### Requirement: Pins move to the document
Pins SHALL be stored in the document for every view. On first use, each machine's running terminals with a non-empty `herdr.pinned` label and a session SHALL get a pin in that machine's document, once; the labels are left in place and no longer read.

#### Scenario: Existing pin
- **WHEN** a running chat had `herdr.pinned` before the update
- **THEN** it is pinned in Chats and in the Inbox after the update

### Requirement: Bounded size
Archive-only entries SHALL be dropped, oldest first, when they are older than 90 days or when the document would exceed the core's size limit. Entries with `group`, `parent`, `pinned`, `title` or `order` SHALL never be dropped.

#### Scenario: Old archive
- **WHEN** a conversation was archived 100 days ago and has no other fields
- **THEN** its entry is gone after the next write
