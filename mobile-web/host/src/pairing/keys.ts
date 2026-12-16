/**
 * Public key lines and the `authorized_keys` file. Keys are matched by type + blob
 * (the comment is free text and differs between copies of the same key).
 */
import { createHash } from "node:crypto";
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export class KeyError extends Error {
  constructor(message: string) { super(message); this.name = "KeyError"; }
}

export interface ParsedKey {
  type: "ssh-ed25519";
  /** Base64 key blob as written in the line. */
  blob: string;
  comment: string;
  /** The normalized one-line form: `ssh-ed25519 <blob>[ <comment>]`. */
  line: string;
  /** `SHA256:...` as `ssh-keygen -l` prints it (base64 without padding). */
  fingerprint: string;
}

const MAX_LINE = 1024;

export function fingerprintOfBlob(blob: Buffer): string {
  return "SHA256:" + createHash("sha256").update(blob).digest("base64").replace(/=+$/, "");
}

/** Parses what the phone sends. Only ssh-ed25519 is accepted; anything else is a KeyError with a clear message. */
export function parsePublicKeyLine(input: unknown): ParsedKey {
  if (typeof input !== "string") throw new KeyError("publicKeyLine must be a string");
  if (input.length > MAX_LINE) throw new KeyError("public key line is too long");
  if (/[\r\n\0]/.test(input.trim())) throw new KeyError("public key must be a single line");
  const m = /^(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(input.trim());
  if (!m) throw new KeyError("not an OpenSSH public key line (expected: ssh-ed25519 <key> [comment])");
  const [, type, blob, comment = ""] = m as unknown as [string, string, string, string?];
  if (type !== "ssh-ed25519") throw new KeyError(`unsupported key type "${type.slice(0, 40)}": only ssh-ed25519 keys can be paired`);
  const raw = /^[A-Za-z0-9+/]+={0,2}$/.test(blob) ? Buffer.from(blob, "base64") : null;
  // wire format: string "ssh-ed25519", string key(32)
  const ok = raw !== null && raw.length === 51 && raw.readUInt32BE(0) === 11 && raw.subarray(4, 15).toString("latin1") === "ssh-ed25519"
    && raw.readUInt32BE(15) === 32 && raw.toString("base64") === blob;
  if (!ok) throw new KeyError("the ssh-ed25519 key is malformed");
  const c = comment.trim();
  return { type, blob, comment: c, line: c ? `${type} ${blob} ${c}` : `${type} ${blob}`, fingerprint: fingerprintOfBlob(raw) };
}

const KEY_TYPE = /(?:^|\s)((?:ssh-|ecdsa-|sk-)[A-Za-z0-9@.-]+)\s+([A-Za-z0-9+/]+={0,2})(?=\s|$)/;

/** `type blob` of an authorized_keys line (options before the type are skipped), or null for comments and junk. */
export function keyIdentity(line: string): string | null {
  const t = line.trim();
  if (!t || t.startsWith("#")) return null;
  const m = KEY_TYPE.exec(t);
  return m ? `${m[1]} ${m[2]}` : null;
}

export const homeOf = (env: NodeJS.ProcessEnv): string => env.HOME || homedir();
export const authorizedKeysPath = (home: string): string => join(home, ".ssh", "authorized_keys");

/** Adds the key unless a line with the same type and blob is there. Creates ~/.ssh (700) and the file (600); existing modes stay. */
export function addAuthorizedKey(home: string, key: ParsedKey): "added" | "present" {
  const dir = join(home, ".ssh");
  const file = authorizedKeysPath(home);
  const id = `${key.type} ${key.blob}`;
  let text = "";
  if (existsSync(file)) {
    text = readFileSync(file, "utf8");
    if (text.split(/\r?\n/).some((l) => keyIdentity(l) === id)) return "present";
  } else {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const fd = openSync(file, "a", 0o600);
  try {
    writeSync(fd, (text && !text.endsWith("\n") ? "\n" : "") + key.line + "\n");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return "added";
}

/** Removes every line holding this key (by type + blob). The file is rewritten only when something matched, keeping its mode. Returns the count. */
export function removeAuthorizedKey(home: string, key: Pick<ParsedKey, "type" | "blob">): number {
  const file = authorizedKeysPath(home);
  if (!existsSync(file)) return 0;
  const id = `${key.type} ${key.blob}`;
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n");
  const kept = lines.filter((l) => keyIdentity(l) !== id);
  const removed = lines.length - kept.length;
  if (removed === 0) return 0;
  const tmp = `${file}.herdr-${process.pid}.tmp`;
  const fd = openSync(tmp, "w", statSync(file).mode & 0o777);
  try {
    writeSync(fd, kept.join("\n"));
    fsyncSync(fd);
  } catch (e) {
    closeSync(fd);
    try { unlinkSync(tmp); } catch { /* best effort */ }
    throw e;
  }
  closeSync(fd);
  chmodSync(tmp, statSync(file).mode & 0o777);
  renameSync(tmp, file);
  return removed;
}
