/**
 * SSH from the page: WebSocket to the relay, SSH over it (@microsoft/dev-tunnels-ssh), host key
 * check, public-key auth with the device key, and `hc connect` exec'd as a Transport.
 */
import { Buffer } from "buffer";
import {
  CommandRequestMessage,
  SshAlgorithms,
  SshAuthenticationType,
  SshClientSession,
  SshSessionConfiguration,
  WebSocketStream,
} from "@microsoft/dev-tunnels-ssh";
import type { SshChannel } from "@microsoft/dev-tunnels-ssh";
import { pinnedFingerprints, type MachineConfig, type Transport } from "../transport";
import { Ed25519Algorithm, Ed25519KeyPair } from "./ed25519";
import { sshFingerprint } from "./keys";
import type { DeviceKey } from "./keys";

/**
 * What runs on the machine: the user's login shell looks `hc` up on its PATH. If the shell
 * answers "command not found" (127), `~/.local/bin/hc` is tried: that is where herdr-core's
 * installer puts it, and a non-interactive login PATH often lacks that directory.
 * Must stay a single-quoted `sh -c` argument so any remote login shell (bash, zsh, fish) passes it
 * through untouched.
 */
export const HC_CONNECT_COMMAND =
  `sh -c '"\${SHELL:-sh}" -lc "exec hc connect"; s=$?; [ "$s" = 127 ] && [ -x "$HOME/.local/bin/hc" ] && exec "$HOME/.local/bin/hc" connect; exit "$s"'`;

/** The machine presented a key that is not pinned. `expected`: the pinned fingerprint(s), joined with ", ". */
export class HostKeyChangedError extends Error {
  override name = "HostKeyChangedError";
  constructor(
    readonly expected: string,
    readonly actual: string,
  ) {
    super(`host key changed: expected ${expected}, got ${actual}`);
  }
}
/** The person declined the first-seen host key. */
export class HostKeyRejectedError extends Error {
  override name = "HostKeyRejectedError";
  constructor(readonly fingerprint: string) {
    super(`host key ${fingerprint} was not accepted`);
  }
}
/** The server refused the phone's public key (it is not in authorized_keys). */
export class KeyNotAuthorizedError extends Error {
  override name = "KeyNotAuthorizedError";
  constructor() {
    super("the machine did not accept this phone's key: it is not in authorized_keys");
  }
}
/** The relay refused, timed out, or could not reach the machine. `message` is readable. */
export class RelayError extends Error {
  override name = "RelayError";
}

export interface OpenOptions {
  /** Called on first connect (no pinned fingerprint at all). Return false to refuse the host key. */
  onHostKey(fingerprint: string, pinned?: string): Promise<boolean>;
  /** Defaults to the global WebSocket. */
  WebSocketImpl?: typeof WebSocket;
  /** Remote command; defaults to HC_CONNECT_COMMAND. */
  command?: string;
  /** Give up on connecting (relay + SSH handshake + exec) after this long. Default 30000. */
  timeoutMs?: number;
}

/**
 * What openHerdrTransport resolves with. The caller persists `hostKeyFingerprint` on the
 * MachineConfig when it was not pinned yet (or after the person accepted it).
 */
export interface HerdrConnection {
  transport: Transport;
  /** SHA256:… fingerprint of the host key the machine presented (pinned or just accepted). */
  hostKeyFingerprint: string;
}

function relayReason(raw: string): string {
  const r = raw.trim();
  return r ? `relay: ${r}` : "relay closed the connection";
}

function openSocket(machine: MachineConfig, Impl: typeof WebSocket): Promise<{ ws: WebSocket; closeReason: () => string | null }> {
  const base = machine.relayUrl.replace(/\/+$/, "");
  const url = `${base}/ssh?host=${encodeURIComponent(machine.host)}&port=${machine.port}`;
  return new Promise((resolve, reject) => {
    let ws: WebSocket;
    try {
      ws = new Impl(url, ["herdr-relay", `token.${machine.relayToken}`]);
    } catch (e) {
      reject(new RelayError(`bad relay URL: ${(e as Error).message}`));
      return;
    }
    ws.binaryType = "arraybuffer";
    let reason: string | null = null;
    let opened = false;
    ws.addEventListener("close", (ev) => {
      reason = relayReason((ev as CloseEvent).reason ?? "");
      if (!opened) reject(new RelayError(reason === "relay closed the connection" ? "could not reach the relay (check its URL and token)" : reason));
    });
    ws.addEventListener("error", (ev) => {
      if (opened) return;
      const msg = String((ev as { message?: string }).message ?? (ev as { error?: Error }).error?.message ?? "");
      if (/\b40[13]\b/.test(msg)) reject(new RelayError("the relay refused the connection (wrong token?)"));
      else reject(new RelayError(`could not reach the relay${msg ? `: ${msg}` : ""}`));
    });
    ws.addEventListener("open", () => {
      opened = true;
      resolve({ ws, closeReason: () => reason });
    });
  });
}

function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, rej) => {
    t = setTimeout(() => {
      onTimeout();
      rej(new RelayError("timed out connecting"));
    }, ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(t));
}

/** Opens the relay socket, SSH session and exec channel, and adapts them to a Transport. */
export async function openHerdrTransport(machine: MachineConfig, key: DeviceKey, opts: OpenOptions): Promise<HerdrConnection> {
  const Impl = opts.WebSocketImpl ?? WebSocket;
  const { ws, closeReason } = await openSocket(machine, Impl);
  const session = (() => {
    const config = new SshSessionConfiguration();
    config.publicKeyAlgorithms.unshift(new Ed25519Algorithm());
    return new SshClientSession(config);
  })();
  const cleanup = () => {
    try {
      session.dispose();
    } catch {}
    try {
      ws.close();
    } catch {}
  };

  let hostFailure: Error | null = null;
  let hostFingerprint = "";
  session.onAuthenticating((e) => {
    if (e.authenticationType !== SshAuthenticationType.serverPublicKey) return;
    e.authenticationPromise = (async () => {
      const blob = await e.publicKey!.getPublicKeyBytes();
      const actual = await sshFingerprint(blob!);
      hostFingerprint = actual;
      // Any pinned fingerprint (the host-sent set, or the one trusted here) connects without asking.
      const pinned = pinnedFingerprints(machine);
      if (pinned.length) {
        if (!pinned.includes(actual)) {
          hostFailure = new HostKeyChangedError(pinned.join(", "), actual);
          return null;
        }
      } else if (!(await opts.onHostKey(actual))) {
        hostFailure = new HostKeyRejectedError(actual);
        return null;
      }
      return {};
    })();
  });

  const connect = async (): Promise<{ channel: SshChannel }> => {
    try {
      await session.connect(new WebSocketStream(ws));
      const ok = await session.authenticate({
        username: machine.user,
        publicKeys: [Ed25519KeyPair.fromCryptoKeyPair(key.cryptoKeyPair, key.publicKeyRaw, key.comment)],
      });
      if (hostFailure) throw hostFailure;
      if (!ok) throw new KeyNotAuthorizedError();
      const channel = await session.openChannel("session");
      return { channel };
    } catch (e) {
      if (hostFailure) throw hostFailure;
      if (e instanceof KeyNotAuthorizedError || e instanceof RelayError) throw e;
      const r = closeReason();
      if (r) throw new RelayError(r);
      throw new RelayError(`ssh connection failed: ${(e as Error).message}`);
    }
  };

  let channel: SshChannel;
  try {
    ({ channel } = await withTimeout(connect(), opts.timeoutMs ?? 30000, cleanup));
  } catch (e) {
    cleanup();
    throw e;
  }

  // Transport adapter. Data that arrives before a callback is registered is held.
  const dataCbs: ((b: Uint8Array) => void)[] = [];
  const errCbs: ((b: Uint8Array) => void)[] = [];
  const closeCbs: ((r: string) => void)[] = [];
  const dataHeld: Uint8Array[] = [];
  const errHeld: Uint8Array[] = [];
  let closed: string | null = null;
  const deliver = (cbs: ((b: Uint8Array) => void)[], held: Uint8Array[], b: Uint8Array) => {
    if (cbs.length) cbs.forEach((cb) => cb(b));
    else held.push(b);
  };
  const finish = (reason: string) => {
    if (closed !== null) return;
    closed = reason;
    cleanup();
    closeCbs.forEach((cb) => cb(reason));
  };

  channel.onDataReceived((buf) => {
    deliver(dataCbs, dataHeld, new Uint8Array(buf));
    channel.adjustWindow(buf.length);
  });
  channel.onExtendedDataReceived((e) => {
    deliver(errCbs, errHeld, new Uint8Array(e.data));
    channel.adjustWindow(e.data.length);
  });
  channel.onClosed((e) => {
    if (e.exitSignal) finish(`killed by signal ${e.exitSignal}${e.errorMessage ? `: ${e.errorMessage}` : ""}`);
    else if (e.error) finish(closeReason() ?? e.error.message);
    else if (e.exitStatus) finish(`exited with status ${e.exitStatus}`);
    else finish("closed");
  });
  session.onClosed((e) => finish(closeReason() ?? (e.message || "connection closed")));
  ws.addEventListener("close", () => finish(closeReason() ?? "connection closed"));

  const req = new CommandRequestMessage();
  req.command = opts.command ?? HC_CONNECT_COMMAND;
  req.wantReply = true;
  let started: boolean;
  try {
    started = await channel.request(req);
  } catch (e) {
    cleanup();
    throw new RelayError(`could not start the command: ${(e as Error).message}`);
  }
  if (!started) {
    cleanup();
    throw new RelayError("the machine refused to run the command");
  }

  const transport: Transport = {
    write(bytes) {
      if (closed !== null) return;
      channel.send(Buffer.from(bytes)).catch((e: Error) => finish(`write failed: ${e.message}`));
    },
    onData(cb) {
      dataCbs.push(cb);
      dataHeld.splice(0).forEach(cb);
    },
    onStderr(cb) {
      errCbs.push(cb);
      errHeld.splice(0).forEach(cb);
    },
    onClose(cb) {
      closeCbs.push(cb);
      if (closed !== null) cb(closed);
    },
    close() {
      if (closed !== null) return;
      channel.close().catch(() => {});
      finish("closed");
    },
  };
  return { transport, hostKeyFingerprint: hostFingerprint };
}
