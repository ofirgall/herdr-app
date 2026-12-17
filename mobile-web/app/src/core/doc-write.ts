/**
 * Writes a shared herdr-core document from the phone: compare-and-set over `doc.get` / `doc.set`
 * with the version read, re-applying the change to the new value on a conflict, at most 3 tries
 * (`hc-doc.js` `update`, over the app's own `Core`). Only `herdr.conversations` is written this way
 * (docs/documents.md); the layout, space-meta and pull-requests documents stay read-only here.
 *
 * A document whose `v` is higher than the schema this app knows is shown but never written: the
 * write rejects with `NewerSchemaError` (tell the person to update Herdr).
 */
import { DOCS } from "@herdr/agent-model/docs.js";
import { V, updater, writable } from "@herdr/agent-model/conversations-doc.js";
import { RpcError } from "./errors";
import type { Core } from "./core";

export const WRITE_TRIES = 3;

/** The document was written by a newer Herdr than this app knows. */
export class NewerSchemaError extends Error {
  constructor(readonly name_: string) {
    super(`${name_} was written by a newer Herdr: update the Herdr app to change it`);
    this.name = "NewerSchemaError";
  }
}

/** Every try conflicted: another writer kept winning. */
export class ConflictError extends Error {
  constructor(name: string, readonly tries: number) {
    super(`${name} changed too often while saving (${tries} tries): try again`);
    this.name = "ConflictError";
  }
}

type Call = Pick<Core, "call">;

const isConflict = (e: unknown) => e instanceof RpcError && e.kind === "conflict";

/**
 * Reads `name` (on machine `on`, null: the core's own), applies `fn(value) -> newValue`, writes it
 * with the version read. `fn` returning `undefined` leaves the document alone. On a conflict the
 * document is read again and `fn` runs again on the new value, up to `tries` times. Resolves the
 * document as written (or as read when `fn` changed nothing). `refuse(value)` true -> `NewerSchemaError`.
 */
export async function updateDoc(
  core: Call,
  name: string,
  fn: (value: any) => any,
  { on = null, tries = WRITE_TRIES, refuse }: { on?: string | null; tries?: number; refuse?: (value: any) => boolean } = {},
): Promise<any> {
  for (let i = 0; i < tries; i++) {
    const r: any = await core.call("doc.get", { name, on });
    const value = r?.value ?? null;
    const version = typeof r?.version === "number" ? r.version : 0;
    if (refuse?.(value)) throw new NewerSchemaError(name);
    const next = fn(value);
    if (next === undefined) return value;
    try {
      await core.call("doc.set", { name, on, value: next, version });
      return next;
    } catch (e) {
      if (isConflict(e)) continue;
      throw e;
    }
  }
  throw new ConflictError(name, tries);
}

/**
 * One change to a machine's `herdr.conversations`: `write` is a shared `with*` writer already bound
 * to its arguments, `(v) => withPin(v, key, now)`; pruning (`fit`) runs on every write. Ids for new
 * groups are made once by the caller (`newGroupId()`), outside `write`. Resolves the written value.
 */
export const writeConversations = (core: Call, on: string | null, write: (value: any) => any, now: number = Date.now()) =>
  updateDoc(core, DOCS.conversations.name, updater(write, now), { on, refuse: (v) => !writable(v) });

/** The schema version the phone writes. */
export const CONVERSATIONS_V = V;
