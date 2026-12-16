/**
 * ssh-ed25519 for @microsoft/dev-tunnels-ssh, backed by WebCrypto.
 *
 * The library ships RSA and ECDSA only. This adds the `ssh-ed25519` public key algorithm, used
 * both for client auth (signing with a NON-EXTRACTABLE CryptoKey through crypto.subtle.sign) and
 * for verifying servers' ed25519 host keys.
 */
import { Buffer } from "buffer";
import { PublicKeyAlgorithm, SshDataReader, SshDataWriter } from "@microsoft/dev-tunnels-ssh";
import type { KeyPair, Signer, Verifier } from "@microsoft/dev-tunnels-ssh";

export const ED25519 = "ssh-ed25519";

/** SSH wire blob of an ed25519 public key: string "ssh-ed25519", string raw32. */
export function ed25519PublicBlob(raw: Uint8Array): Buffer {
  const w = new SshDataWriter(Buffer.alloc(ED25519.length + raw.length + 16));
  w.writeString(ED25519, "ascii");
  w.writeBinary(Buffer.from(raw));
  return w.toBuffer();
}

export class Ed25519KeyPair implements KeyPair {
  comment: string | null = null;
  publicKey?: CryptoKey;
  privateKey?: CryptoKey;
  private rawPublic?: Buffer;

  /** A key pair for signing: the private CryptoKey may be non-extractable. */
  static fromCryptoKeyPair(pair: CryptoKeyPair, rawPublic: Uint8Array, comment?: string): Ed25519KeyPair {
    const k = new Ed25519KeyPair();
    k.publicKey = pair.publicKey;
    k.privateKey = pair.privateKey;
    k.rawPublic = Buffer.from(rawPublic);
    k.comment = comment ?? null;
    return k;
  }

  get keyAlgorithmName() {
    return ED25519;
  }
  get hasPublicKey() {
    return !!this.rawPublic;
  }
  get hasPrivateKey() {
    return !!this.privateKey;
  }
  async setPublicKeyBytes(keyBytes: Buffer): Promise<void> {
    const r = new SshDataReader(keyBytes);
    const name = r.readString("ascii");
    if (name !== ED25519) throw new Error(`Not an ed25519 key: ${name}`);
    const raw = r.readBinary();
    if (raw.length !== 32) throw new Error("Bad ed25519 public key length");
    this.rawPublic = Buffer.from(raw);
    this.publicKey = await crypto.subtle.importKey("raw", this.rawPublic as unknown as BufferSource, { name: "Ed25519" }, true, ["verify"]);
  }
  async getPublicKeyBytes(): Promise<Buffer | null> {
    return this.rawPublic ? ed25519PublicBlob(this.rawPublic) : null;
  }
  async generate(): Promise<void> {
    const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"])) as CryptoKeyPair;
    this.publicKey = pair.publicKey;
    this.privateKey = pair.privateKey;
    this.rawPublic = Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey));
  }
  async importParameters(): Promise<void> {
    throw new Error("ed25519 parameters cannot be imported (the private key is non-extractable).");
  }
  async exportParameters(): Promise<never> {
    throw new Error("ed25519 parameters cannot be exported.");
  }
  dispose(): void {}
}

class Ed25519SignerVerifier implements Signer, Verifier {
  readonly digestLength = 64;
  constructor(private readonly key: Ed25519KeyPair) {}
  async sign(data: Buffer): Promise<Buffer> {
    if (!this.key.privateKey) throw new Error("Private key not set.");
    return Buffer.from(await crypto.subtle.sign({ name: "Ed25519" }, this.key.privateKey, data as unknown as BufferSource));
  }
  async verify(data: Buffer, signature: Buffer): Promise<boolean> {
    if (!this.key.publicKey) throw new Error("Public key not set.");
    return crypto.subtle.verify({ name: "Ed25519" }, this.key.publicKey, signature as unknown as BufferSource, data as unknown as BufferSource);
  }
  dispose(): void {}
}

export class Ed25519Algorithm extends PublicKeyAlgorithm {
  constructor() {
    super(ED25519, ED25519, "none");
  }
  createKeyPair(): KeyPair {
    return new Ed25519KeyPair();
  }
  async generateKeyPair(): Promise<KeyPair> {
    const k = new Ed25519KeyPair();
    await k.generate();
    return k;
  }
  createSigner(keyPair: KeyPair): Signer {
    if (!(keyPair instanceof Ed25519KeyPair)) throw new TypeError("ed25519 key pair expected.");
    return new Ed25519SignerVerifier(keyPair);
  }
  createVerifier(keyPair: KeyPair): Verifier {
    if (!(keyPair instanceof Ed25519KeyPair)) throw new TypeError("ed25519 key pair expected.");
    return new Ed25519SignerVerifier(keyPair);
  }
}
