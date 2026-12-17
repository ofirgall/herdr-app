/**
 * The core names a remote terminal `<machine>/<tN>`; its records carry no `machine` field.
 * The shared resume model (`runningTerminal`, `plan`) wants one, so derive it from the address.
 */
import type { TerminalRecord } from "../../../app/src/core";

/** The machine of a terminal address: `devbox` for `devbox/t3`, null for this computer's `t3`. */
export const machineOfAddress = (address: string): string | null => {
  const slash = address.indexOf("/");
  return slash > 0 ? address.slice(0, slash) : null;
};

export const withMachine = <T extends Pick<TerminalRecord, "address">>(t: T): T & { machine: string | null } => ({ ...t, machine: machineOfAddress(t.address) });
