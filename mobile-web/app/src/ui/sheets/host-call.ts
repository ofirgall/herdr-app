/** What the new-agent screen and the worktree and fork sheets share about calling the host's actions. */
import type { HostApi } from "../../host/api";
import type { MachineSession } from "../../core";
import { useServices } from "../services";

/** The host API with the device token, or undefined while not paired. */
export function useHostCall(): { api: HostApi; token: string } | undefined {
  const { host } = useServices();
  const token = host.pairing.get()?.token;
  return token ? { api: host.api, token } : undefined;
}

/** Whether the paired computer's host can act on this session (it came from the host, not added by hand). */
export const viaHost = (session: MachineSession | undefined): boolean => session?.config.source === "host";

let counter = 0;
/** A fresh request id: the host answers a repeated one with the first answer. */
export const requestId = (): string => `p${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** `~`-shortened home folder in a path. */
export const homeShort = (p: string): string => p.replace(/^\/(?:home|Users)\/[^/]+/, "~");
export const baseName = (p: string): string => p.split(/[/\\]/).filter(Boolean).pop() ?? p;
