import { describeMismatch, type Mismatch } from "./hello";

/**
 * A JSON-RPC error from the core, or a call that was lost or got no reply.
 * `kind` is the core's `error.data.kind`; `transient` marks lost/silent
 * connections (as opposed to the core answering with an error).
 */
export class RpcError extends Error {
  constructor(readonly method: string, readonly rpc: any, message?: string, readonly transient = false) {
    super(message ?? RpcError.describe(method, rpc));
    this.name = "RpcError";
  }
  get kind(): string | undefined {
    const k = this.rpc?.data?.kind;
    return typeof k === "string" ? k : undefined;
  }
  private static describe(method: string, rpc: any): string {
    let text = `${method}: ${typeof rpc?.message === "string" ? rpc.message : "core call failed"}`;
    const hint = rpc?.data?.hint;
    if (typeof hint === "string" && hint) text += ` (${hint})`;
    return text;
  }
}

export function errorKind(e: unknown): string | undefined {
  return e instanceof RpcError ? e.kind : undefined;
}

/** The core's hello says it can't serve this app. */
export class CoreMismatchError extends Error {
  constructor(readonly mismatch: Mismatch, readonly hello: any) {
    super(describeMismatch(mismatch));
    this.name = "CoreMismatchError";
  }
}

/** The machine could not be reached (network, timeout, SSH down). The SSH layer throws this too. */
export class UnreachableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnreachableError";
  }
}

/** `hc` is not installed (or not on the login PATH) on the machine. `detail`: what the shell or core said. */
export class MissingCoreError extends Error {
  constructor(readonly detail = "") {
    super(detail ? `herdr-core is not installed on this machine: ${detail}` : "herdr-core is not installed on this machine");
    this.name = "MissingCoreError";
  }
}
