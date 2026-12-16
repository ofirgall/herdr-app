/** How a machine's connection reads on the Machines screen and in the banners. */
import type { ConnectionStatus } from "../core";
import { HostKeyChangedError, KeyNotAuthorizedError } from "../ssh/ssh";
import { statusText, statusTone } from "./format";

export interface MachineLabel {
  text: string;
  tone: "ok" | "busy" | "bad" | "err";
  /** The pinned host key differs: show both, offer no accept. */
  hostKeyChanged?: HostKeyChangedError;
  keyNotAuthorized?: boolean;
}

/** `problem`: the last connection failure (`Services.problems`), which tells SSH failures apart. */
export function machineLabel(status: ConnectionStatus, version: string | undefined, problem: Error | undefined): MachineLabel {
  if (status.kind !== "connected" && problem instanceof HostKeyChangedError) return { text: "Host key changed", tone: "err", hostKeyChanged: problem };
  if (status.kind !== "connected" && problem instanceof KeyNotAuthorizedError) return { text: "Key not authorized", tone: "bad", keyNotAuthorized: true };
  return { text: statusText(status, version), tone: statusTone(status) };
}
