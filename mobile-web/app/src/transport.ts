/** A duplex byte stream to one program on a machine: today, `hc connect` run over SSH. */
export interface Transport {
  /** Bytes to the program's stdin. */
  write(bytes: Uint8Array): void;
  /** Bytes from the program's stdout, in order. */
  onData(cb: (bytes: Uint8Array) => void): void;
  /** Bytes from the program's stderr (herdr-core prints a JSON error with a hint there). */
  onStderr(cb: (bytes: Uint8Array) => void): void;
  /** Called once when the stream ends for any reason; reason is human-readable. */
  onClose(cb: (reason: string) => void): void;
  close(): void;
}

/** How to reach one machine. Stored on the device. */
export interface MachineConfig {
  id: string;          // stable local id
  name: string;        // what the person calls it, e.g. "vps"
  host: string;
  user: string;
  port: number;        // SSH port, default 22
  relayUrl: string;    // wss://… of the relay
  relayToken: string;
  hostKeyFingerprint?: string; // pinned SHA256 fingerprint, set after first accept
  /**
   * Host key fingerprints the paired computer found in its known_hosts (every algorithm). Any of
   * them, or `hostKeyFingerprint`, is accepted without asking; see `pinnedFingerprints`.
   */
  hostKeyFingerprints?: string[];
  /** "host": the entry came from the paired computer (pairing or a refresh); missing: added by hand. */
  source?: "host";
  /** For host entries: the paired computer's machine name ("From <computer>" on Machines). */
  hostComputer?: string;
  /** For host entries: the host's note, e.g. "needs a direct route from this computer". */
  note?: string;
}

/** Every pinned fingerprint of a machine: the host-sent set plus the one the person trusted. */
export function pinnedFingerprints(m: Pick<MachineConfig, "hostKeyFingerprint" | "hostKeyFingerprints">): string[] {
  const all = [...(m.hostKeyFingerprints ?? []), ...(m.hostKeyFingerprint ? [m.hostKeyFingerprint] : [])];
  return [...new Set(all.filter((f) => typeof f === "string" && f))];
}
