import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KeyError, addAuthorizedKey, authorizedKeysPath, keyIdentity, parsePublicKeyLine, removeAuthorizedKey } from "../../src/pairing/keys.ts";
import { tmpDir } from "../helpers.ts";
import { newKey, readFile } from "./helpers.ts";

const hasKeygen = (() => { try { execFileSync("ssh-keygen", ["-?"], { stdio: "ignore" }); return true; } catch (e) { return (e as any).status !== undefined; } })();
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);

describe("public key lines", () => {
  it("parses an ed25519 line and normalizes the comment", () => {
    const k = parsePublicKeyLine(`  ${newKey("my phone")}  \n`);
    expect(k.type).toBe("ssh-ed25519");
    expect(k.comment).toBe("my phone");
    expect(k.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
  });

  it.skipIf(!hasKeygen)("computes the same fingerprint as ssh-keygen -l", () => {
    for (let i = 0; i < 3; i++) {
      const dir = tmpDir();
      const line = newKey();
      writeFileSync(join(dir, "k.pub"), line + "\n");
      const out = execFileSync("ssh-keygen", ["-l", "-f", join(dir, "k.pub")]).toString();
      expect(out.split(" ")[1]).toBe(parsePublicKeyLine(line).fingerprint);
    }
  });

  it.each([
    ["ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQC7 me", /unsupported key type "ssh-rsa"/],
    ["ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTY= me", /unsupported key type/],
    ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIA== me", /malformed/],
    ["ssh-ed25519", /not an OpenSSH/],
    ["", /not an OpenSSH/],
  ])("rejects %s", (line, why) => {
    expect(() => parsePublicKeyLine(line)).toThrow(KeyError);
    expect(() => parsePublicKeyLine(line)).toThrow(why);
  });
  it("rejects non-strings and multi-line input", () => {
    expect(() => parsePublicKeyLine(5)).toThrow(KeyError);
    expect(() => parsePublicKeyLine(newKey() + "\nssh-ed25519 AAAA")).toThrow(/single line/);
  });
  it("identity ignores options and the comment", () => {
    const k = parsePublicKeyLine(newKey("a"));
    expect(keyIdentity(`command="x y",no-pty ${k.type} ${k.blob} other`)).toBe(`${k.type} ${k.blob}`);
    expect(keyIdentity("# ssh-ed25519 AAAA")).toBeNull();
  });
});

describe("authorized_keys", () => {
  it("creates ~/.ssh as 700 and the file as 600", () => {
    const home = tmpDir();
    const k = parsePublicKeyLine(newKey());
    expect(addAuthorizedKey(home, k)).toBe("added");
    expect(mode(join(home, ".ssh"))).toBe("700");
    expect(mode(authorizedKeysPath(home))).toBe("600");
    expect(readFile(authorizedKeysPath(home))).toBe(k.line + "\n");
  });

  it("keeps existing lines and modes, and adds a newline when the file lacks one", () => {
    const home = tmpDir();
    mkdirSync(join(home, ".ssh"), { mode: 0o755 });
    chmodSync(join(home, ".ssh"), 0o755);
    writeFileSync(authorizedKeysPath(home), "ssh-rsa AAAAold old@box", { mode: 0o644 });
    chmodSync(authorizedKeysPath(home), 0o644);
    const k = parsePublicKeyLine(newKey());
    addAuthorizedKey(home, k);
    expect(readFile(authorizedKeysPath(home))).toBe(`ssh-rsa AAAAold old@box\n${k.line}\n`);
    expect(mode(join(home, ".ssh"))).toBe("755");
    expect(mode(authorizedKeysPath(home))).toBe("644");
  });

  it("does not duplicate a key, even when the comment differs", () => {
    const home = tmpDir();
    const line = newKey("first");
    addAuthorizedKey(home, parsePublicKeyLine(line));
    const again = parsePublicKeyLine(line.replace("first", "another comment"));
    expect(addAuthorizedKey(home, again)).toBe("present");
    expect(readFile(authorizedKeysPath(home)).trim().split("\n")).toHaveLength(1);
  });

  it("removes by blob, keeps other lines and the mode, and leaves the file alone when nothing matches", () => {
    const home = tmpDir();
    const a = parsePublicKeyLine(newKey("a"));
    const b = parsePublicKeyLine(newKey("b"));
    addAuthorizedKey(home, a);
    addAuthorizedKey(home, b);
    const f = authorizedKeysPath(home);
    chmodSync(f, 0o640);
    expect(removeAuthorizedKey(home, { ...a })).toBe(1);
    expect(readFile(f)).toBe(b.line + "\n");
    expect(mode(f)).toBe("640");
    const before = statSync(f).ino;
    expect(removeAuthorizedKey(home, a)).toBe(0);
    expect(statSync(f).ino).toBe(before);
    expect(removeAuthorizedKey(tmpDir(), a)).toBe(0);
    expect(existsSync(join(home, ".ssh", "authorized_keys.herdr-0.tmp"))).toBe(false);
  });
});
