## Context

- The tab strip is the `tab-status` mod in the user's layout (`~/dotfiles/packages/herdr/herdr-app/mods/tab-status/main.js`, `render()` around line 200): it draws `spaces().find(active).tabs`, selects with `tab.select`, moves with `tab.move`, and publishes easymotion targets per tab. It already vendors `agent-model`.
- `tree-sidebar` owns Chats mode: `chats-view.js` builds the cards with the shared model's `build()` and publishes `tree-sidebar.mode` and `tree-sidebar.chat-focus` in shared state (`chats-view.js:23`, `:182`). Opening a chat is `agent.focus` through `main.js:490`.
- Tab keys are core commands bound in `keys.json` (`alt-.`/`alt-,`, `ctrl-tab`/`ctrl-shift-tab`, `cmd-shift-]`/`cmd-shift-[` → `tab.next`/`tab.prev`). Mod commands are bound as `tree-sidebar.<name>` and parsed in `tree-sidebar/commands.js`.
- The phone opens a chat on `ui/screens/Terminal.tsx` or `ui/screens/Conversation.tsx`, reads cards through `ui/use-chats.ts`, and has a pointer swipe helper in `ui/swipe.ts`.
- `chats-card-actions` (not archived yet) added `stepChats`/`runningOrder` to the model and the next/previous chat keys; this change builds on it.

## Goals / Non-Goals

**Goals:**
- One pure computation of the card strip in `shared/agent-model`, used by the desktop mods and the phone.
- The strip and the tab keys follow the card in Chats mode, and stay exactly as today in Spaces mode and on non-chat terminals.
- Mods and phone only.

**Non-Goals:**
- Changing where chats open, resume or archive (spaces and tabs stay the real layout).
- Dragging pills to reorder chats; middle-click or right-click menus on pills beyond what a row offers (a pill's right-click opens the row's chat menu).
- `cmd-1..9` (`tab.select:N`) keep selecting the space's Nth tab; the scroll wheel on the strip keeps stepping the space's tabs.
- The shipped `defaults/mods/tabs` mod.

## Decisions

1. **Model: `cardStrip(cards, focusedTerminal)`** in `shared/agent-model/conversations.js`, returning `{ card: {id, title, kind, machine}, chats: [{id, key, index, title, status, terminal, worktree}] } | null`. It walks the built cards' rows in drawn order (nested included), keeps running, online chat rows, and picks the card whose rows include a row with `terminal`/`terminals` matching the focused terminal. `worktree` is true when the row's folder differs from the repo card's main folder but shares its repo key. Alternative considered: computing in `tab-status` from raw data — rejected, the phone would duplicate it and the order would drift.
2. **Desktop wiring through shared state.** `tree-sidebar` publishes `tree-sidebar.card-strip` (the value above, or null; written only when its JSON changes, like `chat-focus`). `tab-status` reads `tree-sidebar.mode` and `tree-sidebar.card-strip`; when mode is `chats` and the strip is non-null and non-empty it draws pills, otherwise its current tab rendering untouched. Alternative: `tab-status` importing tree-sidebar internals — rejected, mods share only through shared state.
3. **Pills reuse the tab look.** A pill is drawn by the same item builder as a tab (height, pill highlight, flip animation, status mark from `tabStatus`), keyed by chat id; the leading number is the chat's index. Click runs `agent.focus` on its terminal. The worktree mark is a small fork-like glyph after the title.
4. **Shells pill.** Computed in `tab-status`: active space tabs with no pane whose terminal is in the strip's chats. Drawn as a quiet pill "⌄ N"; click opens the existing `menu` overlay with a list of those tabs (new menu kind `tab-list` in the `term-menu`/`menu` mod already used for tabs, or a small popup in `tab-status` if that mod has no list kind — decide while implementing, the behaviour is the spec).
5. **Card-aware tab keys.** New `tree-sidebar` commands `next-tab` / `prev-tab`: when mode is chats and a card strip exists, step through its chats with wrap (reuse `stepChats` over the strip's chats) and `agent.focus`; otherwise run `tab.next` / `tab.prev`. `keys.json` rebinds the six tab next/prev keys to them. Alternative: making `tab-status` intercept keys — rejected, mods get keys only through commands.
6. **Phone pager.** `use-chats.ts` exposes `cardStrip` for the open terminal's address; `Terminal.tsx` and `Conversation.tsx` render a header pager (card name, "i of n", dots, arrows) and attach `swipe.ts` to the header only. Navigation uses the existing `terminalHref` / conversation routes with `replace` so Back returns to Chats.
7. **Version.** `@herdr/agent-model` 1.2.0 (new export), re-vendored into tree-sidebar, tab-status and the shipped Inbox mod per the existing vendor script.

## Risks / Trade-offs

- [A split tab running two chats gives two pills that both show the same tab] → acceptable; selecting either focuses its pane.
- [Strip stale for a frame after focus changes, as shared state updates on the sidebar's render] → tab-status falls back to space tabs when the strip's chats don't include the focused terminal.
- [Rebinding `tab.next` keys to a mod command makes them dead if tree-sidebar is disabled] → the layout always loads tree-sidebar; noted in the keys file comment.
- [Pills number by ctrl+N index while `cmd-N` still selects the space's Nth tab] → accepted for now; listed in Non-Goals.

## Migration Plan

Work on worktrees of herdr-app and dotfiles. Order: model (tests) → vendor → tree-sidebar publish + commands → tab-status pills → keys → phone. Rollback: revert the dotfiles commits (the strip falls back to space tabs with no `card-strip` value) and the phone commit; the model export is additive.
