# Tasks

Work on worktrees, never the main checkouts (`~/dotfiles` is the live config):
`git -C ~/workspace/personal/herdr-app worktree add ../herdr-app-chats-card-actions -b chats-card-actions`
and `git -C ~/dotfiles worktree add ../dotfiles-chats-card-actions -b chats-card-actions`
(commit dotfiles with `--no-verify`). Tick tasks in the main checkout's
`openspec/changes/chats-card-actions/tasks.md`. Use an isolated core and a scratch
`HERDR_APP_HOME` for live checks; never stop or restart the real core, app or phone host.

## 0. Setup

- [x] 0.1 Create both worktrees and `npm ci` where the tests need it; verify `bun test shared/agent-model` and the tree-sidebar `bun test` pass on the fresh worktrees

## 1. Shared model

- [x] 1.1 `conversations.js`: append the `less` row when closed rows are revealed; verify tests for the Show less, Nothing revealed and Busy repo scenarios
- [x] 1.2 `conversations.js`: `card.scope` (repo card: its repo; user group: distinct repos of all its chats, hidden ones included); verify unit tests
- [x] 1.3 `fr.js`: `scopeQueries(scope, text)` and `inScope(session, scope, repoOf)` (dir: substring query per repo, exact repo-key filter, cap of 8 repos); verify table tests incl. a `drift-tools` false hit and `.ez`/`.claude/worktrees` worktrees
- [x] 1.4 `new-space.js`: `plan(..., { chat: true })` returns a tab in the open space whose folder matches (branch switch off), else today's plan; agent-only tiles helper; verify unit tests for match, no match, branch on
- [x] 1.5 `commands.js`-style helper for Chats order stepping if it belongs in the model (else in tree-sidebar), bump the package patch version, regenerate types, update README; verify `just model-test`

## 2. Desktop

- [x] 2.1 Re-vendor the model into tree-sidebar, new-space, resume and the shipped Inbox (`defaults/mods/agents`); verify the vendor checks
- [x] 2.2 tree-sidebar: draw the `less` row and reset `chatsMore[cardId]`; verify a render test and a live check via a command in the dev window
- [x] 2.3 tree-sidebar: a search button on repo and user-group card headers opening `resume` with `scope`; verify a render test and the overlay props
- [x] 2.4 resume: `scope` prop, chip with ×/backspace removal, scoped queries without the 14-day limit, `inScope` filtering; verify tests with a fake `exec` (scoped, unscoped, chip removed)
- [x] 2.5 new-space: `mode: "chat"` (title "New chat", task box first and focused, agent tiles only, where-it-opens hint) and Create into a tab of the matching space; verify tests and a live Create in the dev window for both tab and new space
- [x] 2.6 sidebar-header and card +: in Chats mode open new-space with `mode: "chat"` and the focused conversation's or card's folder; verify the props passed
- [x] 2.7 commands: in Chats mode next/prev-agent and next/prev-entry step running conversations in Chats order with wrap; Spaces mode unchanged; verify unit tests for step, wrap, nothing focused, and Spaces unchanged
- [x] 2.8 Update the tree-sidebar README (Show less, card search, New chat, keys in Chats mode); verify it names each

## 3. Phone

- [x] 3.1 Draw the `less` row and reset `chatsUi.more[cardId]`; verify a component test
- [x] 3.2 Card search button → `#/search?chats=1&scope=…`; Past chats shows a removable chip; verify route and component tests
- [x] 3.3 Host: `GET /api/chats` accepts `scope`, runs the scoped queries and filters with `inScope`; verify host tests (repo, user group, false substring hit, removed scope)
- [x] 3.4 Typecheck, app and host test suites, demo walk updated for Show less and card search; verify all pass

## 4. Integration

- [ ] 4.1 Validate the change (`openspec validate chats-card-actions --strict`), then fast-forward both worktree branches into master, remove the worktrees, reinstall the app and phone host, relink the changed mods; verify the app and host start and Chats shows Show less, card search, New chat and ctrl+./ctrl+, live

## Workflow follow-up

- Push herdr-app and dotfiles when the user asks; archive the change after.
