# Proposal

## Why

Herdr organises work by space, but you think in conversations: the chat you
forked, the one waiting on you, the one you closed yesterday and want back.
Claude desktop's sidebar shows exactly that, and Herdr has all the parts (live
terminals, fr's session index, fork lineage, the Spaces card UI) but no view that
puts conversations first. The desktop sidebar and the phone must show the same
conversations, organised the same way, from one shared model and one shared
document, so organising on one shows up on the other.

Preview: the "Conversation view options" canvas
(https://claude.ai/artifact/WTe1r94TTkuH9ypQxMoNJW).

## What Changes

- **A Chats view on desktop**: a mode of the tree-sidebar mod, toggled from the
  sidebar header (Spaces / Chats). Conversations sit in cards that look exactly like
  space cards. The cards are Pinned, one per repo (automatic), groups you make,
  each machine's cards (offline machines greyed), and Archived.
- **A Chats tab on the phone**, separate from Spaces. Tab bar: Inbox, Chats, +,
  Spaces, PRs, Search. The app opens on Chats.
- **Conversations from two sources, joined by session id**:
  - running agents, identified by the terminal's `session` (from `core-session-field`);
  - closed sessions from fr: the last 14 days, 10 per repo, then "Show more".
    The list filters nothing out; search filters nothing out either.
- **Nesting**: forks nest under their parent automatically. You can also drag a
  chat onto another chat to nest it, or onto a card to move it into that group.
  On the phone, long-press opens "Move to group" and "Nest under". You can order
  chats by hand inside a group.
- **Per-chat actions**: pin (replaces the `herdr.pinned` label, migrated once),
  rename, archive, move, nest.
  - Archiving a running chat closes its pane, and asks first while the agent is
    working or blocked.
  - A running chat always beats its archive mark, and resuming one clears it.
- **Groups**: one automatic group per repo, with worktrees grouped under their
  main repo. Renaming an automatic group turns it into your own group with its
  current chats frozen. A group never mixes machines.
- **Index**: running chats get ctrl+N numbers in Chats order (the existing
  `tree-sidebar.agent-N` keys).
- **Hover card / sheet**: shows the space, machine, branch, folder, model and last
  turn, with Open/Resume, Pin, Rename, Move, Archive. The space appears only here.
- **Resume**:
  - opens a tab in the open space for the chat's folder, else in a new space;
  - when the worktree folder is gone, it is recreated first, after asking where
    the branch should point.
- **+ in Chats** starts a new chat in the focused chat's repo. A card's + uses
  that card's repo.
- **New shared document `herdr.conversations`**, one per machine: groups, manual
  parents, pins, archive, titles, order.
  - The phone now writes shared documents, using compare-and-set. This is a
    **policy change** from "the phone never writes", and `docs/documents.md` is
    updated to say so.
- **New shared module `shared/agent-model/conversations.js`** (plus a `groups.js`
  split out of `space-meta.js`). It builds the list once; the desktop and the
  phone only draw it.

## Capabilities

### New Capabilities

- `chats/conversation-model`: what a conversation is, where it comes from (live +
  fr), how sources join, repo grouping, nesting, ordering, the closed-chat window,
  indexes, and offline machines. Shared by both clients.
- `chats/conversation-doc`: the `herdr.conversations` document: its schema,
  placement per machine, write rules for the desktop and the phone, migration of
  `herdr.pinned`, and pruning.
- `chats/desktop-sidebar`: the tree-sidebar Chats mode: header toggle, cards, hover
  card, drag to move/nest/reorder, menus, archive confirmation, + and ctrl+N.
- `chats/phone-tab`: the phone's Chats tab, start tab, long-press actions, sheets.
- `chats/resume`: opening and resuming a conversation from either client,
  including recreating a deleted worktree.

### Modified Capabilities

None in `openspec/specs/` (only `mobile-web/web-panes` and `mobile-web/web-proxy`
exist; neither changes).

## Impact

- **Depends on** `core-session-field` (the terminal `session` field).
- **herdr-app**:
  - `shared/agent-model/` (new `conversations.js`, `groups.js`, `docs.js` entry
    with no legacy name, fr helpers for the recent window and repo keys, tests and
    types);
  - `mobile-web/app` (Chats tab, route, screens, sheets, doc writer, start tab);
  - `mobile-web/host` (a recent-chats route reusing the fr runner and cache);
  - `docs/documents.md`, `docs/labels.md`, `defaults/AGENTS.md`.
- **~/dotfiles** (`packages/herdr/herdr-app/mods`):
  - `tree-sidebar`: Chats mode, re-vendored model, generalised drag;
  - `sidebar-header`: toggle, Chats-aware + and search;
  - `term-menu`: chat menus;
  - a confirm dialog, `keys.json` for a toggle binding, and the Inbox pin
    migration.
- **Behaviour changes for users**:
  - Pins move from the terminal label to the document.
  - The phone gains a sixth tab and opens on Chats.
