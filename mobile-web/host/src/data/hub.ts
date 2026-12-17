/**
 * The data hub (design D4): the facts the host holds, a growing `seq`, and the subscribers.
 * Trackers write with `publish`; a value that did not change (JSON compare) sends nothing.
 * Every subscriber gets a full `snapshot` event first; there is no replay buffer.
 *
 * Fact kinds (event name → snapshot field):
 *   agent (+ agent-gone) → agents{key: Summary}     place → places{key: Place}
 *   create → creates[]                              jobs → jobs[]        watches → watches[]
 *   tools → tools + machineTools                    pr-poller → prPoller
 * `emit` sends an event that is not kept (`job-done`, `job-failed`).
 */
import type { StreamSink } from "../router.ts";

export const MAX_BUFFERED = 1024 * 1024;

type Shape = "record" | "list" | "value" | "spread";
interface Kind { field: string; shape: Shape; initial: unknown; gone?: string }

const KINDS: Record<string, Kind> = {
  agent: { field: "agents", shape: "record", initial: {}, gone: "agent-gone" },
  place: { field: "places", shape: "record", initial: {} },
  create: { field: "creates", shape: "list", initial: [] },
  jobs: { field: "jobs", shape: "value", initial: [] },
  watches: { field: "watches", shape: "value", initial: [] },
  tools: { field: "tools", shape: "spread", initial: { tools: {}, machineTools: {} } },
  "pr-poller": { field: "prPoller", shape: "value", initial: { holder: null, state: "idle" } },
};

export type FactKind = keyof typeof KINDS;

export interface HubOptions {
  /** Fixed snapshot fields (`machine`, `actions`), read on every snapshot. */
  base?: () => Record<string, unknown>;
  maxBuffered?: number;
  log?: (line: string) => void;
}

export class DataHub {
  private _seq = 0;
  private facts = new Map<string, Map<string | null, unknown>>();
  private json = new Map<string, string>();
  private subs = new Set<StreamSink>();

  constructor(private opts: HubOptions = {}) {}

  get seq(): number { return this._seq; }
  get subscribers(): number { return this.subs.size; }

  /**
   * Sets one fact. `key` is the agent address or place key (null for a single-valued kind). `undefined`
   * removes a keyed fact. Returns whether anything changed (and was sent).
   */
  publish(kind: FactKind, key: string | null, value: unknown): boolean {
    const k = KINDS[kind];
    if (!k) throw new Error(`unknown fact kind ${kind}`);
    const slot = this.facts.get(kind) ?? new Map<string | null, unknown>();
    this.facts.set(kind, slot);
    const id = `${kind}\u0000${key}`;
    if (value === undefined) {
      if (!slot.has(key)) return false;
      slot.delete(key);
      this.json.delete(id);
      this.send(k.gone ?? kind, { key, ...(k.gone ? {} : { gone: true }) });
      return true;
    }
    const text = JSON.stringify(value);
    if (this.json.get(id) === text) return false;
    slot.set(key, value);
    this.json.set(id, text);
    this.send(kind, k.shape === "record" ? { key, value } : k.shape === "list" ? { key, value } : k.shape === "spread" ? { ...(value as object) } : { value });
    return true;
  }

  /** The current value of a keyed fact. */
  get(kind: FactKind, key: string | null = null): unknown { return this.facts.get(kind)?.get(key); }
  /** Keys of a keyed kind. */
  keys(kind: FactKind): string[] { return [...(this.facts.get(kind)?.keys() ?? [])].filter((k): k is string => k !== null); }

  /** An event the phone sees once and the snapshot does not keep. */
  emit(event: string, data: Record<string, unknown> = {}): void { this.send(event, data); }

  snapshot(): Record<string, unknown> {
    const out: Record<string, unknown> = { seq: this._seq, ...(this.opts.base?.() ?? {}) };
    for (const [kind, k] of Object.entries(KINDS)) {
      const slot = this.facts.get(kind);
      if (k.shape === "record") out[k.field] = Object.fromEntries([...(slot?.entries() ?? [])].map(([key, v]) => [String(key), v]));
      else if (k.shape === "list") out[k.field] = [...(slot?.values() ?? [])];
      else if (k.shape === "spread") Object.assign(out, k.initial as object, slot?.get(null) as object | undefined);
      else out[k.field] = slot?.has(null) ? slot.get(null) : k.initial;
    }
    return out;
  }

  /** `snapshot` goes to `sink` first. Returns the unsubscribe. */
  subscribe(sink: StreamSink): () => void {
    sink.send("snapshot", this.snapshot());
    this.subs.add(sink);
    return () => { this.subs.delete(sink); };
  }

  private send(event: string, data: Record<string, unknown>): void {
    this._seq++;
    const payload = { seq: this._seq, ...data };
    const limit = this.opts.maxBuffered ?? MAX_BUFFERED;
    for (const sink of [...this.subs]) {
      if (sink.buffered() > limit) {
        this.opts.log?.("data: closing a stream more than 1 MiB behind");
        this.subs.delete(sink);
        sink.close();
        continue;
      }
      if (!sink.send(event, payload)) this.subs.delete(sink);
    }
  }
}
