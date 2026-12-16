/** Paired devices in devices.json. Tokens are stored only as SHA-256 hashes. */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { State, StateFile } from "../state.ts";

export interface DeviceRecord {
  id: string;
  /** Unique (case-insensitive); a used name gets `-2`, `-3`, ... */
  name: string;
  publicKeyLine: string;
  fingerprint: string;
  /** base64url SHA-256 of the device token; empty once revoked. */
  tokenHash: string;
  pairedAt: string;
  lastSeenAt: string | null;
  /** Token already invalid. Only records written by older versions have it: `revoke` now removes the record. */
  revoked?: true;
}

/** What `authenticateDevice` returns: the record without the hash. */
export type DeviceInfo = Omit<DeviceRecord, "tokenHash">;

interface DevicesFile { devices: DeviceRecord[] }

const LAST_SEEN_EVERY_MS = 60_000;

const sha = (s: string): Buffer => createHash("sha256").update(s).digest();

export function cleanDeviceName(input: unknown): string {
  const s = typeof input === "string" ? input.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40) : "";
  return s || "phone";
}

export class DeviceStore {
  private file: StateFile<DevicesFile>;

  constructor(state: State, private now: () => number = Date.now) {
    this.file = state.file<DevicesFile>("devices.json", {
      default: () => ({ devices: [] }),
      validate: (raw) => {
        const list = (raw as DevicesFile | null)?.devices;
        if (!Array.isArray(list) || !list.every((d) => d && typeof d.id === "string" && typeof d.name === "string" && typeof d.tokenHash === "string")) {
          throw new Error("expected {devices: [{id, name, tokenHash, ...}]}");
        }
        // Older versions also stored `installedOn` (remote machines the key was added to); it is ignored and dropped on the next write.
        return { devices: list.map((d) => { const { installedOn: _old, ...rest } = d as DeviceRecord & { installedOn?: unknown }; return rest; }) };
      },
    });
  }

  /** All records, revoked ones included. */
  all(): DeviceRecord[] { return this.file.load().devices; }
  /** Devices whose token works. */
  active(): DeviceRecord[] { return this.all().filter((d) => !d.revoked); }

  /** `name` exactly, else case-insensitively. */
  find(name: string): DeviceRecord | undefined {
    const all = this.all();
    return all.find((d) => d.name === name) ?? all.find((d) => d.name.toLowerCase() === name.toLowerCase());
  }

  /** Adds a device. Returns the record and the token: it is not stored and is not retrievable later. */
  create(init: { name: string; publicKeyLine: string; fingerprint: string }): { device: DeviceRecord; token: string } {
    const token = randomBytes(32).toString("base64url");
    let device!: DeviceRecord;
    this.file.update((cur) => {
      const taken = new Set(cur.devices.map((d) => d.name.toLowerCase()));
      const base = cleanDeviceName(init.name);
      let name = base;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base}-${n}`;
      device = {
        id: randomUUID(), name, publicKeyLine: init.publicKeyLine, fingerprint: init.fingerprint,
        tokenHash: sha(token).toString("base64url"), pairedAt: new Date(this.now()).toISOString(), lastSeenAt: null,
      };
      return { devices: [...cur.devices, device] };
    });
    return { device, token };
  }

  /**
   * The device a token belongs to, or null. Hashes of every device are compared with
   * timingSafeEqual and the loop never exits early, so timing says nothing about which
   * token matched. Updates lastSeenAt, written at most once a minute.
   */
  authenticate(token: string): DeviceInfo | null {
    if (typeof token !== "string" || !token) return null;
    const probe = sha(token);
    let hit: DeviceRecord | undefined;
    for (const d of this.all()) {
      const stored = Buffer.from(d.tokenHash, "base64url");
      const ok = stored.length === probe.length && timingSafeEqual(stored, probe);
      if (ok && !d.revoked) hit = d;
    }
    if (!hit) return null;
    const seen = hit.lastSeenAt ? Date.parse(hit.lastSeenAt) : 0;
    if (!(this.now() - seen < LAST_SEEN_EVERY_MS)) {
      const stamp = new Date(this.now()).toISOString();
      try {
        this.file.update((cur) => ({ devices: cur.devices.map((d) => (d.id === hit!.id ? { ...d, lastSeenAt: stamp } : d)) }));
        hit = { ...hit, lastSeenAt: stamp };
      } catch { /* a failed timestamp must not lock the phone out */ }
    }
    const { tokenHash: _hash, ...info } = hit;
    return info;
  }

  update(id: string, fn: (d: DeviceRecord) => DeviceRecord): void {
    this.file.update((cur) => ({ devices: cur.devices.map((d) => (d.id === id ? fn(d) : d)) }));
  }

  /** Invalidates the token at once; the record stays (as `revoked`) until `remove`. */
  revoke(id: string): void { this.update(id, (d) => ({ ...d, tokenHash: "", revoked: true })); }

  remove(id: string): void {
    this.file.update((cur) => ({ devices: cur.devices.filter((d) => d.id !== id) }));
  }
}
