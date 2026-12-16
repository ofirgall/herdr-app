/**
 * @microsoft/dev-tunnels-ssh uses a global `Buffer` while its modules load.
 * Browsers have none: install the `buffer` package's before anything imports the SSH layer.
 * Must be the first import of main.tsx.
 */
import { Buffer } from "buffer";

const g = globalThis as { Buffer?: unknown };
g.Buffer ??= Buffer;

// Browserify shims it pulls in (randombytes) read `global`.
const w = globalThis as { global?: unknown };
w.global ??= globalThis;
