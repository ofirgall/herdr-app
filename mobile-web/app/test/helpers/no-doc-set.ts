/**
 * The phone never writes the layout, space-meta or pull-requests documents: the computer and the
 * host own them. Its one write is `herdr.conversations` (core/doc-write.ts), which this guard lets through. Wrap a fake core with `guardNoDocSet(peer)`: its `doc.set` and `doc.update` throw,
 * and the call is also recorded, so a test fails even when the app catches the error.
 */
import type { FakePeer } from "../core/helpers";

export const DOC_WRITE_METHODS: readonly string[] = ["doc.set", "doc.update"];

export class DocSetError extends Error {
  constructor(readonly method: string, readonly params: unknown) {
    super(`the phone must never call ${method} (${JSON.stringify(params)})`);
  }
}

const violations: DocSetError[] = [];

/** The doc writes seen since the last call (and forgets them). */
export function takeDocWrites(): DocSetError[] {
  return violations.splice(0);
}

/** Makes `peer` refuse document writes. Returns the peer. */
export function guardNoDocSet<P extends FakePeer>(peer: P): P {
  const get = peer.handlers.get.bind(peer.handlers);
  peer.handlers.get = (method: string) => {
    if (!DOC_WRITE_METHODS.includes(method)) return get(method);
    const handler = get(method);
    return (params: any, p: FakePeer) => {
      if (params?.name === "herdr.conversations" && handler) return handler(params, p);
      const e = new DocSetError(method, params);
      violations.push(e);
      throw e;
    };
  };
  return peer;
}
