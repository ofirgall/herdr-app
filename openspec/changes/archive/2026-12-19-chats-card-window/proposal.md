## Why

In Chats mode the sidebar groups conversations into cards, but the window's tab strip still shows the active space's tabs. A repo card spans several spaces (the main checkout and one per worktree), so the next chat in the same card sometimes moves the highlight and sometimes swaps the whole strip, and nothing in the sidebar predicts which. The window should count the same thing as the sidebar in each mode. The concepts were compared in the "Chats window concept" page; the user chose card = window.

## What Changes

- In Chats mode the desktop tab strip shows the focused card's running chats as pills, in the card's row order, numbered with the same ctrl+N numbers as the rows; chats running in a worktree get a small worktree mark.
- The active space's tabs that hold no listed chat (shells and other programs) fold into one trailing "shells" pill that opens a menu of those tabs.
- The focused card is the card that holds the focused chat's row: Pinned and user groups count as cards, so their strip mixes repos.
- When the focused terminal is not a listed chat (a shell, or Chats mode with no chat focused), the strip shows the active space's tabs as today.
- In Chats mode the next/previous tab keys step through the card's chat pills (wrapping); ctrl+N and ctrl+. / ctrl+, stay global. In Spaces mode the keys and the strip behave as today.
- Opening, New chat, Resume and Archive keep their placement rules; only what the strip draws changes.
- On the phone, a running chat's screen (terminal or conversation) gets a pager across its card's running chats: a swipe on the screen's header bar or its arrows moves to the previous/next chat, with dots for position.
- The shared model gains the card strip computation so desktop and phone agree on members and order.

## Capabilities

### New Capabilities
- `chats/card-window`: what the window shows in Chats mode on the desktop: the card strip, its pills, the shells pill, the fallback to space tabs, and the tab keys.

### Modified Capabilities
- `chats/conversation-model`: adds the card strip (which running chats a card offers, their order and numbers) to the shared model.
- `chats/phone-tab`: adds the pager across the card's running chats on a chat's screen.

## Impact

- `shared/agent-model` (herdr-app): new pure function for the card strip, re-vendored into the mods that use it; version bump.
- dotfiles mods: `tree-sidebar` publishes the focused card's strip in shared state and handles the card-aware tab-step commands; `tab-status` draws chat pills and the shells pill in Chats mode; `keys.json` binds the tab next/previous keys to the card-aware commands.
- Phone app (`mobile-web/app`): pager on the terminal and conversation screens, fed from the same model.
- No app-core or herdr-core change. The shipped `defaults/mods/tabs` is unchanged.
