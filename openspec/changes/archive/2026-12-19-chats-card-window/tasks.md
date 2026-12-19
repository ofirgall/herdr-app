## 1. Shared model

- [x] 1.1 Add `cardStrip(cards, focusedTerminal)` to `shared/agent-model/conversations.js` (running, online chats of the card holding the focused row, drawn order with nesting, index, title, status, terminal, worktree flag; null when the terminal runs no listed chat); verify with new unit tests for a repo card spanning a worktree, Pinned, a user group, a shell terminal (null) and an offline machine
- [x] 1.2 Bump `@herdr/agent-model` to 1.2.0 and re-vendor into `defaults/mods/agents` (herdr-app) and into dotfiles `tree-sidebar` and `tab-status`; verify `bun test` in `shared/agent-model` and the vendor check pass

## 2. Desktop sidebar (dotfiles tree-sidebar)

- [x] 2.1 Publish `tree-sidebar.card-strip` from `chats-view.js` (only when its JSON changes; null in Spaces mode); verify with a tree-sidebar test that the value follows focus and mode
- [x] 2.2 Add `next-tab` / `prev-tab` commands in `commands.js` (step the card strip with wrap in Chats mode, else `tab.next` / `tab.prev`); verify with command tests for card stepping, wrap, a shell terminal and Spaces mode

## 3. Tab strip (dotfiles tab-status)

- [x] 3.1 In Chats mode with a card strip, draw chat pills (index, status mark, title, worktree mark) with the tab look, select by `agent.focus`, right-click opens the chat's menu; otherwise keep the current rendering; verify with a pure test of the pill list and by `bun test` in tab-status
- [x] 3.2 Add the shells pill (count of active-space tabs with no strip chat) and its menu listing those tabs, choosing one runs `tab.select`; verify with a pure test of which tabs fold
- [x] 3.3 Publish easymotion targets for pills (`agent:<terminal>`) instead of tabs while pills are drawn; verify the existing easymotion test still passes

## 4. Keys

- [x] 4.1 Rebind `alt-.`, `alt-,`, `ctrl-tab`, `ctrl-shift-tab`, `cmd-shift-]`, `cmd-shift-[` in dotfiles `keys.json` to `tree-sidebar.next-tab` / `tree-sidebar.prev-tab`; verify the keys file parses and the dotfiles keys test passes

## 5. Phone

- [x] 5.1 Expose the card strip for an open terminal in `use-chats.ts`; verify with a unit test using the demo data
- [x] 5.2 Header pager on `Terminal.tsx` and `Conversation.tsx` (card name, "i of n", dots, arrows, header-only swipe via `swipe.ts`, route replace, hidden with one chat); verify with component tests and in the demo build in a phone-sized browser

## 6. Verification

- [ ] 6.1 Run all suites (model, tree-sidebar, tab-status, phone typecheck and tests, `cargo test` unaffected) on the merged result, install, relink mods, and check live in Chats mode: pills stay put across a worktree chat, another card swaps the strip, shells pill menu, tab keys wrap within the card, Spaces mode unchanged; phone pager swipes across the card

## Workflow follow-up

- Merge worktrees to master, push herdr-app and dotfiles, archive `chats-card-actions` first, then this change.
