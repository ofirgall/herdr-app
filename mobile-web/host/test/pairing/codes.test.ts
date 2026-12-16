import { describe, expect, it } from "vitest";
import { ALPHABET, Codes, formatCode, normalizeCode, randomCode } from "../../src/pairing/codes.ts";

describe("code format", () => {
  it("is 8 characters of Crockford base32 without I, L, O, U", () => {
    for (let i = 0; i < 200; i++) {
      const c = randomCode();
      expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
      expect(c).not.toMatch(/[ILOU]/);
    }
    expect(ALPHABET).toHaveLength(32);
  });
  it("is shown as XXXX-XXXX and typed back in any case, with dashes, spaces, O for 0, I and L for 1", () => {
    expect(formatCode("ABCD1234")).toBe("ABCD-1234");
    expect(normalizeCode("abcd-1234")).toBe("ABCD1234");
    expect(normalizeCode(" abcd 1234 ")).toBe("ABCD1234");
    expect(normalizeCode("ABCD-I23O")).toBe("ABCD1230");
    expect(normalizeCode("ABCDL234")).toBe("ABCD1234");
    expect(normalizeCode("ABCD123")).toBeNull();
    expect(normalizeCode("ABCD-123U")).toBeNull();
    expect(normalizeCode(42)).toBeNull();
  });
});

describe("code window", () => {
  const make = (extra = {}) => {
    let t = 1_000_000;
    const c = new Codes({ now: () => t, random: () => "ABCD1234", ...extra });
    return { c, advance: (ms: number) => { t += ms; } };
  };

  it("accepts the code once, in any spelling", () => {
    const { c } = make();
    const { code } = c.open();
    expect(code).toBe("ABCD-1234");
    expect(c.check("abcd 1234")).toMatchObject({ ok: true });
    expect(c.check(code)).toEqual({ ok: false, reason: "used" });
  });

  it("expires after 10 minutes", () => {
    const { c, advance } = make();
    c.open();
    advance(10 * 60 * 1000 + 1);
    expect(c.check("ABCD1234")).toEqual({ ok: false, reason: "expired" });
  });

  it("still works just before the end", () => {
    const { c, advance } = make();
    c.open();
    advance(10 * 60 * 1000 - 1);
    expect(c.check("ABCD1234")).toMatchObject({ ok: true });
  });

  it("5 wrong codes lock the window; the right code is then refused until a new open", async () => {
    const { c } = make();
    const { window } = c.open();
    for (let i = 0; i < 4; i++) expect(c.check("ZZZZ9999")).toEqual({ ok: false, reason: "wrong" });
    expect(c.check("ZZZZ9999")).toEqual({ ok: false, reason: "locked" });
    expect(await window.ended).toEqual({ kind: "locked" });
    expect(c.check("ABCD1234")).toEqual({ ok: false, reason: "locked" });
    c.open();
    expect(c.check("ABCD1234")).toMatchObject({ ok: true });
  });

  it("does not count malformed input as a guess, and says none before any open", () => {
    const { c } = make();
    expect(c.check("ABCD1234")).toEqual({ ok: false, reason: "none" });
    c.open();
    for (let i = 0; i < 10; i++) expect(c.check("short")).toEqual({ ok: false, reason: "invalid" });
    expect(c.check("ABCD1234")).toMatchObject({ ok: true });
  });

  it("keeps only a hash of the code", () => {
    const { c } = make();
    const { window } = c.open();
    expect(JSON.stringify(Object.values(window).filter((v) => typeof v === "string"))).not.toContain("ABCD");
    expect(window.hash).toHaveLength(32);
  });

  it("a new window cancels the old one", async () => {
    const { c } = make();
    const a = c.open().window;
    c.open();
    expect(await a.ended).toEqual({ kind: "cancelled" });
  });
});
