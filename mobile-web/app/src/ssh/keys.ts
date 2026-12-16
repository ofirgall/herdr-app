/**
 * The phone's SSH identity: one ed25519 key pair in IndexedDB. The private half is a WebCrypto
 * CryptoKey created non-extractable; structured clone stores it without ever exposing its bytes.
 */
import { Buffer } from "buffer";
import { ed25519PublicBlob } from "./ed25519";

const DB_NAME = "herdr-mobile";
const STORE = "keys";
const RECORD = "device";

export interface DeviceKey {
  /** `ssh-ed25519 <base64 wire blob> herdr-<deviceName>`: what goes in authorized_keys. */
  publicKeyLine: string;
  /** `SHA256:…` as `ssh-keygen -l` prints it. */
  fingerprint: string;
  /** The key comment, `herdr-<deviceName>`. */
  comment: string;
  /** ISO date the key was created. */
  createdAt: string;
  /** Raw 32-byte ed25519 public key. */
  publicKeyRaw: Uint8Array;
  /** SSH wire encoding of the public key. */
  publicKeyBlob: Uint8Array;
  /** The CryptoKey pair; `privateKey.extractable` is false. Sign with crypto.subtle.sign. */
  cryptoKeyPair: CryptoKeyPair;
}

interface Stored {
  pair: CryptoKeyPair;
  createdAt: string;
  comment: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(db: IDBDatabase, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = f(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** `SHA256:` + unpadded base64 of the SHA-256 of an SSH public key wire blob. */
export async function sshFingerprint(blob: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", blob as BufferSource);
  return "SHA256:" + Buffer.from(digest).toString("base64").replace(/=+$/, "");
}

async function toDeviceKey(s: Stored): Promise<DeviceKey> {
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", s.pair.publicKey));
  const blob = new Uint8Array(ed25519PublicBlob(raw));
  return {
    publicKeyLine: `ssh-ed25519 ${Buffer.from(blob).toString("base64")} ${s.comment}`,
    fingerprint: await sshFingerprint(blob),
    comment: s.comment,
    createdAt: s.createdAt,
    publicKeyRaw: raw,
    publicKeyBlob: blob,
    cryptoKeyPair: s.pair,
  };
}

/** Loads the device key, creating and storing it on first use. */
export async function loadOrCreateDeviceKey(deviceName: string): Promise<DeviceKey> {
  const db = await openDb();
  try {
    const existing = (await run(db, "readonly", (s) => s.get(RECORD))) as Stored | undefined;
    if (existing) return toDeviceKey(existing);
    const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"])) as CryptoKeyPair;
    const rec: Stored = { pair, createdAt: new Date().toISOString(), comment: `herdr-${deviceName}` };
    // add() fails if another tab created one meanwhile; then use theirs.
    try {
      await run(db, "readwrite", (s) => s.add(rec, RECORD));
    } catch {
      const winner = (await run(db, "readonly", (s) => s.get(RECORD))) as Stored | undefined;
      if (winner) return toDeviceKey(winner);
      throw new Error("could not store the device key");
    }
    return toDeviceKey(rec);
  } finally {
    db.close();
  }
}
