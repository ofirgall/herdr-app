# Proposal

## Why

Since closed chats moved behind "Show N more", a card with many closed chats has
no way back once opened. There is also no way to look for an older conversation of
one repo without opening the global search and typing its path. And the header's
+ in Chats mode only starts a bare agent, while the New space dialog already knows
projects, agents, branches and a first message. Chats should reuse it, set up for
starting a conversation.

## What Changes

- **Show less**: a card that shows any closed chats because of "Show more" gets a
  "Show less" row. It hides them all again, back to running chats only. It is on
  the desktop and the phone, drawn from a row the shared model adds.
- **Search this card**: repo and user-group cards get a search button that opens
  chat search (fr) limited to that card:
  - a repo card limits it to that repo, worktrees included;
  - a user group limits it to the repos of its chats.

  On the desktop it opens the resume dialog with a removable scope chip. On the
  phone it opens Search › Past chats with the same scope. Results reach beyond the
  14-day window.
- **New chat dialog**: in Chats mode, the header's + (and a card's +) opens the New
  space dialog in a chat mode:
  - it is titled "New chat" and leads with "What should it do?";
  - only agent tiles are offered (no plain terminal);
  - the project is preselected from the focused conversation, or from the card.

  Create puts the chat in a new tab of the open space for the chosen folder, or in
  a new space when none matches, as Resume does. Turning the branch switch on
  still makes a worktree and its space.
- **Next/previous chat keys**: in Chats mode, `tree-sidebar.next-agent` / `prev-agent`
  (ctrl+. / ctrl+,) and `next-entry` / `prev-entry` step through running conversations
  in Chats order (wrapping), instead of the hidden spaces tree. Today they do nothing
  useful there.
- Work happens on git worktrees of herdr-app and dotfiles, not the main checkouts
  (dotfiles' checkout is the live config).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chats/conversation-model`: the closed-conversations window gains the "Show less"
  row.
- `chats/desktop-sidebar`: "New chat" now opens the dialog in chat mode; new
  requirements for Show less, card search and next/previous chat keys.
- `chats/phone-tab`: new requirements for Show less and card search.

## Impact

- **herdr-app:**
  - `shared/agent-model/conversations.js`: a `less` row, and card scope data for search;
  - `shared/agent-model/fr.js` / `new-space.js` helpers if needed;
  - re-vendoring into the shipped Inbox;
  - `mobile-web/app`: card rows, search scope, use-chats;
  - `mobile-web/host`: chats search filter by repo.
- **dotfiles** mods:
  - `tree-sidebar`: Show less, card search button, + into the dialog;
  - `resume`: scope prop and chip;
  - `new-space`: chat mode prop;
  - `sidebar-header`: + in Chats mode; `tree-sidebar` `commands.js` for next/prev in Chats mode.
- No core change. No change to Spaces mode or to the plain New space dialog.
