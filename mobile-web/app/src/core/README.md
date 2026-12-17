# src/core: the herdr-core client

A TypeScript port of the desktop's core client (`src/hc.rs`, `src/remote_shell.rs`
and the label rules of `docs/labels.md`). Pure logic: it takes a `Transport`
(`src/transport.ts`, produced by the SSH layer) and has no UI or network code.
Import from `src/core` (the `index.ts` barrel).

## Modules

| File | What it is |
| --- | --- |
| `frames.ts` | 9-byte frame header, `encodeFrame`, `FrameDecoder` (any split of the byte stream). |
| `hello.ts` | `checkHello` (generation 1, version >= `CORE_MIN_VERSION`, method list >= `USES`), `connectError`. |
| `core-version.ts` | `CORE_MIN_VERSION`, a copy of `distribution/core-version`. |
| `errors.ts` | `RpcError` (`kind`, `transient`), `CoreMismatchError`, `UnreachableError`, `MissingCoreError`. |
| `core.ts` | `Core`: hello, RPC `call`, channels (`subscribe`, `attach`, `input`, `credit`, `resize`...), `run`. |
| `events.ts` | `EventLines`: the event stream applied to a terminal list (port of `hc::EventLines`). |
| `labels.ts` | `groupOf`, `agentRows`, `sortRows`, `SeenWriter` (seen / mark unread / pin). |
| `layout.ts` | `readLayout`: the machine's `herdr-app` document as spaces, tabs, terminal addresses. Read only. |
| `meta.ts` | `readSpaceMeta`, `readPrDoc`, `readConversations`: shared documents, read. |
| `doc-write.ts` | `writeConversations(core, on, write, now)` / `updateDoc`: compare-and-set `doc.get`/`doc.set` (3 tries, refuses a higher `v`) with the shared `with*` writers. The only document the phone writes. |
| `machines.ts` | `MachineStore` (device storage), `MachineSession` (one machine kept connected), `MachineManager` (all). |
| `reconnect.ts` | `Backoff`, `VisibilitySource` / `documentVisibility`. |
| `agents.ts` | `checkInstalled`, `launchArgv`, `startAgent`. |

Updating the oldest supported core: change `distribution/core-version` and
`CORE_MIN_VERSION` in `core-version.ts` together (a test compares them when run
inside the repo). `USES` in `hello.ts` is a copy of `hc::USES`.

## How a screen subscribes

State is framework-agnostic: every holder has `subscribe(listener) -> unsubscribe`
and a snapshot getter, and snapshots are replaced, never mutated (compare by
identity). With Preact, wrap them in a signal or `useSyncExternalStore`-style
hook, e.g. `useEffect(() => session.subscribe(() => setState(session.state)), [])`.

```ts
const store = new MachineStore();                       // localStorage
const machines = new MachineManager({ store, connect: (config) => sshConnect(config) }); // starts one session per machine
const stop = machines.subscribe(() => render());        // any session or the machine list changed
machines.list()                                         // MachineSession[]
machines.inbox(filterMachineId?)                        // AgentRow[] sorted: needs-you, working, done, idle
machines.resolve("studio", "mb-air/t3")                 // a link's machine (id, host:<name> or name) -> {session, address}
```

`MachineSession.state`:

- `status`: `connecting | connected | unreachable{reason} | error{message} | too-old{have,need} | missing-core{message}`.
  After a drop it is `unreachable` while the retry waits; last known `terminals`,
  `layout` and `rows` stay (hide or dim them while `status.kind !== "connected"`).
- `version`: the core's version. `epoch`: changes on every (re)connect.
- `terminals`: live core records (`TerminalRecord`). `layout`: spaces, tabs, terminal addresses. `rows`: sorted agents.

`session.retry()` is the Retry button. `session.onReattach(cb)` fires after a
reconnect: terminal views call `attach` again. Reconnects use 1 s, 2 s ... 30 s
(with jitter), restart at once when the page becomes visible, and a visible page
probes a socket that looks connected.

## Actions

- **Inbox rows**: `AgentRow` (`group`, `pinned`, `program`, `place`, `machineName`, `status`, `since`, `title`, `turn`, `seen`,
  `origin`). A computer's core forwards its remote machines' agents (`mb-air/t3`, `origin: "mb-air"`); `inbox()` leaves
  that copy out while a machine named `mb-air` is connected directly, and keeps it otherwise (attach and input then go
  through the forwarding machine's core, with the full address).
  Machine filter is the UI's `machines.inbox(id)`; keep the choice with `store.setPref("inbox.machine", id)`.
- **Terminal screen**: `const core = session.connectedCore!`, then
  `const a = await core.attach(address, {cols, rows, display}, (item) => ...)` where `item` is
  `{kind:"data", bytes}` (call `core.credit(a.channel, bytes.length)` as you consume), `{kind:"closed", payload}`
  (the program ended; `payload.exit_code`) or `{kind:"lost"}`.
  Typing: `core.input(a.channel, bytes)`; engine replies (xterm.js `onBinary`/query answers): `core.automaticInput`;
  `core.resize`, `core.focus(channel, true|false)`, `core.facts`, `core.detach(channel)` on leaving.
- **Seen**: `session.seen.open(address)` / `.close(address)` while a terminal is on screen;
  `session.seen.setVisible(false)` when another screen covers it (the session already tracks the page foreground).
  `session.seen.markUnread(address)`, `.pin(address)`, `.unpin(address)`.
- **Spaces browser**: `session.state.layout.spaces[].tabs[].terminals` (addresses), joined to
  `session.state.terminals` by `address` (agents have a status word; plain terminals do not). `locate(layout, address)`.
  The app never writes the layout; its one document write is `herdr.conversations` (`doc-write.ts`).
- **New agent**: `store.recentFolders(id)`; `await checkInstalled(session, ["claude","codex","pi"])` ->
  names found; `startAgent(session, {program, cwd, prompt?, cols, rows})` -> address, then
  `store.rememberFolder(id, cwd)` and open the terminal. Errors are `RpcError` with the core's message.
- **Machines screen**: `store.add/update/remove`, `store.replace(list)` (one change, e.g. a refresh from the paired host); to test a connection before saving, use `Core.connect(transport)`
  directly (it rejects with `CoreMismatchError`, `MissingCoreError`, `UnreachableError` or the core's own message) and
  `classifyError(e)` to get the status to show.

## What counts as an agent

A live terminal whose `status` report has a state word (`working`, `blocked`, `error`, `idle`, `done`, ...):
the desktop only treats a terminal as an agent once `hc::status_word` gives one (`window.rs` `terminals_listed`,
`Model::status`). The program is `status.app` (`claude-code` shows as `claude`), else the command that runs
(`foreground.argv`, else `argv`, looking through the login-shell wrapper), as `programs::of`.
Sub-agents (`parent` set) are included; `AgentRow.child` marks them.
