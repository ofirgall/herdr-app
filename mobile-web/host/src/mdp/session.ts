/** Which Claude session an agent terminal runs (design D2), and where the terminal lives. */
import { programOf, type TerminalRecord } from "../../../app/src/core";
import { LABEL, transcriptPath } from "../data/peek.ts";

/** The daemon's session id pattern (`SID` in the viewer's routes). */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** Claude: the program the agent model detects, or the core's own `session {agent: "claude"}`. */
export const isClaude = (t: TerminalRecord): boolean => t.session?.agent === "claude" || programOf(t) === "claude";

/**
 * The session id: the record's public `session` field when the core gives one, else the base name of the
 * `claude.transcript` label (checked as the peek checks it). null when neither names a session.
 */
export function sessionOf(t: TerminalRecord): string | null {
  const s = t.session;
  if (s?.agent === "claude" && typeof s.id === "string" && SESSION_ID.test(s.id)) return s.id;
  const path = transcriptPath(t.labels?.[LABEL]);
  if (!path) return null;
  const id = path.slice(path.lastIndexOf("/") + 1, -".jsonl".length);
  return SESSION_ID.test(id) ? id : null;
}

export interface Where {
  /** The machine the terminal runs on (this computer's name for a local one). */
  machine: string;
  /** The core's address: `t3`, or `devbox/t3` for a remote terminal. */
  address: string;
  /** The hub's agent key: `<machine>/<local address>`. */
  key: string;
}

/** Where a core address lives: a `name/` prefix is the machine, else this computer. */
export function whereIs(address: string, thisMachine: string): Where {
  const slash = address.indexOf("/");
  const machine = slash > 0 ? address.slice(0, slash) : thisMachine;
  return { machine, address, key: `${machine}/${slash > 0 ? address.slice(slash + 1) : address}` };
}

/**
 * The core address a phone request names. The phone says `machine` and `address` either way round: this
 * computer's name with `devbox/t3`, or `devbox` with `t3`.
 */
export function coreAddress(machine: string, address: string, thisMachine: string): string {
  if (address.indexOf("/") > 0) return address;
  return machine === thisMachine ? address : `${machine}/${address}`;
}
