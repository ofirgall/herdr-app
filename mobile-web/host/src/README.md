# Host internals

How the host process is put together, and where each feature plugs in.
(User docs go in `../README.md`, task 3.7.)

```
cli.ts ──► commands (run start stop status logs + extraCommands)
              │ control.sock (JSON lines)
run ──► Host ─┬─ State       typed JSON files, atomic, 700/600
              ├─ Control     unix socket, command registry
              ├─ Http        static app, /api router, relay at /ssh
              ├─ CoreLink    our own `hc connect` (reconnects)
              ├─ StatusRegistry
              └─ modules     features register themselves
```

Everything external goes through an injected seam, so tests use fakes:
`CommandRunner` (`runner.ts`: tailscale, ssh, ssh-keygen), `TransportFactory`
(`spawn-transport.ts`: `hc connect`; tests pass `fakeCore.connect()` from the app's
demo `FakeCore`), `State({dir, fs})`. Tests use a temp `HERDR_MOBILE_HOME`
(keep it short: unix socket paths are limited to about 100 characters).
Never run `hc`, the app, `tailscale serve`, launchctl or systemctl in tests.

Environment: `HERDR_MOBILE_HOME` (state folder), `HERDR_MOBILE_PORT`, `HERDR_MOBILE_WEB_PORT` (https port of the web
origin, CLI side), `HERDR_MOBILE_WEB_LISTEN_PORT` (local web listener, default app port + 1),
`HERDR_MOBILE_DIST` (app build), `HERDR_MOBILE_HC` (hc binary; set it to a
nonexistent path in tests that start a real `run` so it never reaches a real core).

## Wiring a feature in

A feature is a `HostModule` plus optional CLI commands and hooks. Add one line to
each of these lists (small, so parallel branches merge cleanly):

| List | File | Type |
| --- | --- | --- |
| `modules` | `modules/index.ts` | `(host: Host) => void \| Promise<void>`, run in order before HTTP listens |
| `extraCommands` | `commands/index.ts` | `CliCommand {name, summary, run(ctx, args)}` |
| `cliHooks.onStarted` / `.onStopping` | `commands/index.ts` | see below |

### Host (`host.ts`)

```ts
host.state: State            host.http: Http           host.control: Control
host.core: CoreLink          host.runner: CommandRunner host.env, host.dist, host.log(line)
host.status.add(name, () => Record<string, unknown> | Promise<...>)   // fields merged at status top level
host.setUrl(url | null); host.url
host.reportError(e)          // shows as `lastError` in status, logs it
host.onStopping(fn)          // runs at shutdown (also on SIGTERM), before HTTP closes
host.runChecks(): Promise<CheckReport>
host.shutdown(): Promise<void>; host.done: Promise<void>
```

Status always has `version pid startedAt uptimeMs url port core{state,version,error}
devices push lastError`. `devices` (number) and `push` (boolean) default to `0`/`false`:
pairing and push override them with a provider, e.g.
`host.status.add("pairing", () => ({ devices: n }))`. Other keys print as `key: value`.

### State (`state.ts`)

```ts
const f = host.state.file("devices.json", { default: () => ({ devices: [] }), validate?: (raw) => T });
f.load(): T            // default when missing; throws StateError when corrupt (never silently reset)
f.save(v)              // temp file (600) in the same folder, fsync, rename
f.update(cur => next)  // load + save, synchronous
host.state.path("x")   // other files in the folder (sockets, logs)
```

Each module owns its files: `devices.json` (pairing), `subscriptions.json`, `vapid.json`,
`notifier.json` (push), `serve.json` (tailscale), `settings.json`. The folder is 700, files 600.
Use `validate` to reject wrong shapes (reported as `StateError`). Corrupt files are an error
for the caller to surface (`host.reportError`), not something to overwrite.

### Http (`http.ts`, `router.ts`)

```ts
host.http.router.add(method, "/api/pair/:id" | /regex/, async (req: ApiRequest) => json | reply(status, body) , { auth: "device" | "open" })
host.http.setAuthenticator((token) => Device | null | Promise<...>)  // pairing; stub returns null
host.http.setAllow(() => string[])                                    // default ["127.0.0.1:22"]; pairing sets exactly that
```

- `auth` defaults to `"device"` (fail closed). `req.device` is set on device routes.
  `/api/health` is open. Unknown `/api/*` is 404 JSON, wrong method 405.
- Handlers return a value (200 JSON), `reply(201, body)`, `reply(204)`, or throw
  `HttpError(status, message)`. Other throws are 500 with no detail.
- `req.body` is parsed JSON (limit 64 KiB, 413 above, 400 on bad JSON); `req.params`, `req.query`.
- The relay at `/ssh` authorizes with the same authenticator (the bearer token is the
  device token) and reads `allow` per connection.
- Static files come from `host.dist`; routes must not collide with `/api` and `/ssh`.

### Control (`control.ts`)

```ts
host.control.add("pair", async (ctx) => {
  ctx.emit("waiting", { code });                 // event to the CLI
  if (!(await ctx.confirm(`Allow "${name}"? ${fp}`))) return { ok: false };   // appends [y/N]
  const line = await ctx.ask("Install key on vps? [Y/n] ");
  ctx.signal  // aborts when the CLI disconnects (ctrl-c)
  return result;                                  // sent as the final line
});
```

Protocol (one request per connection, JSON lines): client `{id,cmd,args}`; server
`{id,type:"event"|"ask"|"result"|"error",...}`; client answers `{id,type:"answer",qid,value}`.
On the CLI side `ctx.call(cmd, args, { onEvent })` in a `CliCommand` runs it and answers
questions at the terminal through `ctx.io.readLine`. Built-in commands: `ping status stop set-url`.
A stale socket from a dead process is removed on start; a live one refuses a second host.

### CLI (`cli.ts`, `cli-types.ts`)

```ts
const cmd: CliCommand = { name: "devices", summary: "...", async run(ctx, args) { ...; return 0; } };
```
`ctx` has `io {out, err, readLine}`, `env`, `state`, `runner`, `coreTransport`, `dist`, `port`,
`flags {port, service, follow, lines, json}`, `running()`, `call()`. Commands other than `run`
talk to the host over the socket, so they work only while it runs (`ControlUnavailable`
becomes a "not running" message). Test CLI commands through `main(argv, deps)` with
injected `io`, `state`, `runner`.

**start/stop hooks** (`cliHooks`, run in the CLI process):
- `onStarted(ctx, {url, report, alreadyRunning})` after the host answers. `report.ok("tailscale")`,
  `ok("https")`, `ok("core")`, `ok("sshd")`, `ok("dist")` say what to skip. Return `{url}` to
  publish the URL (stored with `set-url`; `start` prints it, `status` shows it). It runs again
  when `start` finds a host already running, so keep it idempotent.
- `onStopping(ctx)` before `stop` asks the host to exit.
- These do not run when a service manager stops the process. Anything that must happen then
  goes in `host.onStopping(...)` inside a module. `--service` is parsed into `ctx.flags.service`
  and currently only prints a note; the service agent replaces that.

### Web (`web/`)

`web/index.ts` is a module (`startWeb(host, opts)` in tests; `opts` injects `publicOrigin`, `listenPort`, `now`,
`connectTimeoutMs`, `readLayout`, `listMachines`, `machineName`). It adds `GET /api/web`, `POST /api/web/open`, the
control command `set-web {origin, reason?}` (what `start` tells the host after `tailscale serve`), the `web` status field and an
`onDeviceRevoked` hook. `proxy.ts` is the web listener (tickets at `/__herdr/open`, streaming proxy, upgrades),
`grants.ts` the in-memory tickets and grants, `bridge.ts` the route and bridge script for other machines
(`host.spawn`, injectable), `layout.ts` finds `@web` blocks. The web origin is: the injected/`set-web` origin, else the url
in `serve-web.json`, else the local listener when no URL is published, else unavailable (with a reason).

### Data (`data/`)

The data module (`data/index.ts`, `dataModule` in `modules/index.ts`) serves `GET /api/data/snapshot` and the SSE stream
`GET /api/data/events` (first event `snapshot`, then change events with a growing `seq`, a `: ping` comment every 25 s). Features
(agent insight, project data, actions, push extensions) plug in without touching the module: write one function and add
**one import and one array entry** in `data/features.ts` (the only shared file).

```ts
export const myFeature: DataFeature = (ctx) => {          // ctx: DataContext
  ctx.addRoute("GET", "/api/places", async (req) => ...);   // device auth, fail closed
  ctx.addAction("fork");                                     // the snapshot's `actions` is exactly what features add
  ctx.hub.publish("agent", "mac/t3", summary);               // kinds: agent place create jobs watches tools pr-poller
  ctx.hub.emit("job-done", { id });                          // an event the snapshot does not keep
  ctx.onActivate(() => start());  ctx.onDeactivate(() => stop());   // first stream opens / 60 s after the last closes
  await ctx.exec.exec(["git", "status"], { machine: "devbox", cwd, timeoutMs });   // this computer: host.runner; else core machine.exec
  await ctx.tools.get("fr", machine);                        // shared-model detection, cached 5 min per machine
};
```

- `hub.publish(kind, key, value)` sends only when the JSON changed; `undefined` removes a keyed fact (`agent-gone`). Every
  (re)connect starts with a full `snapshot`; a client more than 1 MiB behind is closed.
- Trackers run only while a stream is open (`onActivate`/`onDeactivate`). Things that must always run (ez jobs, command-done)
  start from the feature function itself.
- `exec.resolve(name)` throws a 404 `<name> is not a machine this computer knows`; `exec.modExec` is the mods' `exec(cmd, args, {on})` shape.
  `machine.exec` stdout is base64 on the wire; the seam decodes it. Names from the shared model go through `data/conventions.ts`.
- Streams: `router.addStream(path, (req, sink) => unsubscribe)`; `sink.send(event, data)`, `sink.close()`. `http.closeStreamsOf(deviceId)`
  ends a revoked device's streams (the data module hooks `onDeviceRevoked`).
- `ctx.addRawRoute(method, path, (req, res) => ...)` (`router.addRaw`) is a device-authenticated route that writes its own response
  (status, headers, a streamed body); the viewer proxy (`mdp/proxy.ts`) is the one user. `ctx.mdp` is the per-machine viewer daemon links.
- The hub's `agent` fact has two writers, merged by `mdp/facts.ts` (`factsOf(host, hub)`): the transcript tracker (`setBase`) and the
  conversation tracker (`setExtra`: `conversation`, `asks`). Publish agent facts through it, not with `hub.publish("agent", ...)`.
- Tests: `test/data/helpers.ts` (`scriptedCore`, `dataHost`; the API is described at its top).

### CoreLink (`core-link.ts`)

```ts
host.core.call(method, params, timeoutMs?)    // rejects "not connected" when down
host.core.onEvents((e: {type:"snapshot", lines} | {type:"changes", lines, pushed}) => ...)
host.core.onState((s: "connecting"|"connected"|"disconnected"|"stopped") => ...)
host.core.lines  // EventLines of the current connection (live(), all(), takeSeen())
host.core.hello, .version, .lastError, .whenConnected(ms)
```
It reconnects with the app's `Backoff` and takes a fresh snapshot each time (a `snapshot`
event means "forget dedupe assumptions about terminals you haven't seen"). It grants event
credit as it consumes (the core stops sending after the initial 1 MiB otherwise).

### Checks (`checks.ts`)

`runChecks(deps)` returns results with `id title ok message? fix? details?`; `details` of the
tailscale check carries `{binary, dnsName, certDomains}` for the serve setup. `bins.ts` has
`tailscalePath()` and `hcPath()`. Notes for modules: use `host.runner` for external
commands; it never throws and returns `{code, stdout, stderr, error?}`.

Not done here (owned by later tasks): log rotation, `--service`, tailscale serve, user docs.
