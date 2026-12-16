import type { CliCommand, CliHooks } from "../cli-types.ts";
import { pairingCommands } from "../pairing/cli.ts";
import { serveOnStarted, serveOnStopping } from "../tailscale/serve.ts";
import { pushCommands } from "../push/index.ts";

/**
 * Extra CLI subcommands (pair, devices, revoke, machines, push-test, ...).
 * Each parallel feature adds one line here.
 */
export const extraCommands: CliCommand[] = [...pairingCommands, ...pushCommands];

/**
 * Steps `start` and `stop` run around the host (tailscale serve, user service).
 * Each parallel feature pushes its function here.
 */
export const cliHooks: CliHooks = { onStarted: [serveOnStarted], onStopping: [serveOnStopping] };
