/**
 * The shared `herdr.space-meta`, `herdr.pull-requests` and `herdr.conversations` documents, read (the phone
 * writes only herdr.conversations). `herdr.*` is read first; the legacy `ofir.*` name is read while `herdr.*` was
 * never written (`@herdr/agent-model` docs.pick).
 */
import { DOCS, pick } from "@herdr/agent-model/docs.js";
import type { Core } from "./core";

/** Every document name that carries what `readSpaceMeta` or `readPrDoc` reads. */
export const META_DOCS: readonly string[] = [DOCS.spaceMeta.name, DOCS.spaceMeta.legacy];
export const PR_DOCS: readonly string[] = [DOCS.pullRequests.name, DOCS.pullRequests.legacy];

type DocRead = { value: unknown; version: number };

const asRead = (r: any): DocRead => ({ value: r?.value ?? null, version: typeof r?.version === "number" ? r.version : 0 });

async function readDoc(core: Pick<Core, "call">, doc: { name: string; legacy: string }, on?: string | null): Promise<unknown | undefined> {
  const get = (name: string) => core.call("doc.get", { name, on: on ?? null }).then(asRead);
  const current = await get(doc.name);
  // The legacy document is only asked for while the current one was never written.
  const legacy = current.version > 0 ? undefined : await get(doc.legacy).catch(() => undefined);
  const { value } = pick(current, legacy);
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}

/** The space-meta document value (`undefined` when missing or not an object). A core error rejects. `on`: read another machine's. */
export const readSpaceMeta = (core: Pick<Core, "call">, on?: string | null) => readDoc(core, DOCS.spaceMeta, on);

/** The pull-requests document value (`undefined` when missing or not an object). A core error rejects. */
export const readPrDoc = (core: Pick<Core, "call">) => readDoc(core, DOCS.pullRequests);

/**
 * A machine's `herdr.conversations` document and its version (`null` value: never written). It has no legacy
 * name, so only the current one is read. `on`: another machine's core, null: this one's.
 */
export async function readConversations(core: Pick<Core, "call">, on?: string | null): Promise<{ value: unknown | null; version: number }> {
  const r = asRead(await core.call("doc.get", { name: DOCS.conversations.name, on: on ?? null }));
  return { value: r.value && typeof r.value === "object" && !Array.isArray(r.value) ? r.value : null, version: r.version };
}
