# Proposal

## Why

On the phone, an agent opens as its terminal. A terminal is the wrong way to read a long Claude answer, a diagram or a plan, and the wrong way to answer a multi-select question. Quick replies type `y\r` blind into whatever dialog is open.

The markdown viewer (claude-markdown-viewer, change `mobile-viewer`) now ships its conversation view as an embeddable bundle, with a phone layout. Its daemon also exposes Claude's pending asks (questions, plan approval, permission prompts) and accepts answers to them. herdr-mobile can host that view and stream only the daemon's data through the paired host.

## What Changes

- **The host proxies each machine's viewer daemon.**
  - It finds the daemon with `mdp daemon --ensure`: locally on this computer, and on remote machines over the same route web panes use.
  - It forwards only the daemon's session data API and event streams, under `/api/mdp/:machine/...`, with the daemon's token, which never reaches the phone.
  - It maps an agent terminal to its Claude session, first from the core's public `session` field, else from the `claude.transcript` label.
  - The snapshot says per agent whether its conversation is available, and why not.
- **A conversation screen.** `#/c/<machine>/<address>` mounts the viewer's embedded conversation in its phone layout, through a transport over the host proxy:
  - live turns, the composer that edits and sends the agent's shared draft, and the ask forms;
  - a Terminal action switches to the existing Terminal screen for the same agent, whose header gains a Conversation action back;
  - the agent sheet stays on long-press and `⋯`.
- **Tapping an agent opens its conversation.** In the Inbox, the Chats tab (running Claude chats), the Spaces tree, the Space screen, Search and pushes, an agent whose conversation is available opens the conversation screen instead of its terminal. Plain shells, other agents and agents without a reachable daemon open the terminal as today.
  - **BREAKING (behaviour):** a tap that opened the Terminal screen now opens the conversation for Claude agents.
- **Asks reuse the existing alerts.** No new push kind and no new Inbox group.
  - The host follows each machine's all-sessions ask stream.
  - A needs-you push for an agent with an open ask names the question, and opens the conversation with the ask's form.
  - The needs-you Inbox row offers the ask's own choices as quick replies (single-select questions and permission choices) in place of y / n / continue. Other asks get an "Answer" button that opens the form.
  - Hide agent text still blanks all of this.
- **Packaging.** `mobile-web/app` depends on the viewer's built embed (`dist/embed/`) the way it depends on `@herdr/agent-model`. Its service worker precaches the embed's code, worker and lazy chunks. The dots package builds the viewer before the app.

## Capabilities

### New Capabilities
- `mobile-web/conversation-proxy`: how the host finds each machine's viewer daemon, maps agents to sessions, forwards the daemon's data routes and event streams, follows asks, and reports per-agent availability.
- `mobile-web/agent-conversation`: the phone's conversation screen: mounting the embedded viewer, switching between conversation and terminal, and what opens it.

### Modified Capabilities
- `mobile-web/terminal-view`: opening an agent attaches to its terminal only when no conversation is available, or when chosen with the Terminal action.
- `mobile-web/spaces-browser`: tapping an agent row opens its conversation when one is available.
- `mobile-web/agents-inbox`: a needs-you row with an open ask offers the ask's choices or an Answer button, in place of y / n / continue.
- `chats/phone-tab`: tapping a running Claude chat opens its conversation screen, and the conversation sheet's Open leads there too.
- `mobile-web/push-notifications`: a needs-you push for an agent with an open ask names the question and opens the conversation on the ask. Other pushes for Claude agents open the conversation.

## Impact

- **`mobile-web/host`:** a new `mdp/` module (discovery, session mapping, proxy, asks follower), new routes under `/api/mdp/`, snapshot fields, and changes to the notifier's needs-you payload and tap URL.
- **`mobile-web/app`:**
  - the conversation route and screen, the transport over the host;
  - the tap targets in Inbox, Spaces, the Space screen and Search;
  - Inbox quick replies from asks, and Terminal header actions;
  - the service worker precache list, and a dependency on the viewer's embed.
- **Dependencies:**
  - claude-markdown-viewer's `mobile-viewer` change: the embed, the daemon's ask registry, Bearer access and `protocol`;
  - `mdp` on each machine's `PATH`;
- **dots** (`packages/herdr/herdr-app/package.toml`): build the viewer's embed before `mobile-web/app`.
- **Spec bookkeeping.** The modified capabilities live in `add-mobile-web-mvp`, `add-mobile-onboarding-and-push`, `mobile-feature-parity` and `mobile-host-data`. These must be archived before this change is.
