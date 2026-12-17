import { CORE_MIN_VERSION } from "./core-version";

/** The supported core API generation; a generation change requires a matching app update. */
export const GENERATION = 1;

/** What the app calls on the core: a core without one of them can't run it. */
export const USES: readonly string[] = [
  "terminal.run", "terminal.list", "terminal.kill", "terminal.label", "terminal.attach",
  "terminal.keep", "terminal.send", "doc.get", "doc.set", "events.subscribe",
];

export const HELLO_LINE = '{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true}}\n';

export type Mismatch =
  /** Older than the oldest supported core: update the core. */
  | { kind: "too-old"; have: string; need: string }
  /** A newer generation than this app speaks: update the app. */
  | { kind: "newer"; generation: number }
  /** It lacks methods the app calls: update the core. */
  | { kind: "missing"; methods: string[] };

export function semver(v: string): [number, number, number] {
  const parts = v.trim().replace(/^hc /, "").split(/[.-]/).map((n) => (/^\d+$/.test(n) ? Number(n) : 0));
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

export function semverLess(a: string, b: string): boolean {
  const [x, y] = [semver(a), semver(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
}

/** Whether a core's hello result says it can serve this app (null: it can). Mirrors `hc::check`. */
export function checkHello(hello: any): Mismatch | null {
  const generation = typeof hello?.generation === "number" ? hello.generation : 0;
  if (generation > GENERATION) return { kind: "newer", generation };
  const have = typeof hello?.version === "string" ? hello.version : "0.0.0";
  if (generation < GENERATION || semverLess(have, CORE_MIN_VERSION)) {
    return { kind: "too-old", have, need: CORE_MIN_VERSION };
  }
  const methods: unknown[] = Array.isArray(hello?.methods) ? hello.methods : [];
  const missing = USES.filter((m) => !methods.includes(m));
  return missing.length ? { kind: "missing", methods: missing } : null;
}

/** A readable sentence for a mismatch. */
export function describeMismatch(m: Mismatch): string {
  switch (m.kind) {
    case "too-old": return `herdr-core ${m.have} is too old: this app needs ${m.need} or newer. Update herdr-core on that machine.`;
    case "newer": return `herdr-core speaks API generation ${m.generation}, newer than this app understands. Update the app.`;
    case "missing": return `herdr-core lacks methods this app needs (${m.methods.join(", ")}). Update herdr-core on that machine.`;
  }
}

/** The core's own JSON error on stderr (`{error:{message,hint}}`), as `connect_error`. */
export function connectError(stderr: string): string | null {
  let reply: any;
  try { reply = JSON.parse(stderr.trim()); } catch { return null; }
  const message = reply?.error?.message;
  if (typeof message !== "string") return null;
  const hint = reply.error.hint;
  return typeof hint === "string" && hint ? `${message}\n\n${hint}` : message;
}
