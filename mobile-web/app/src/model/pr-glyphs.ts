/**
 * The agent-model's PR tokens carry desktop Nerd Font code points (Unicode private use). The phone has no
 * Nerd Font, so the model scrubs them here, once, and every renderer draws `PrIcon` (ui/pr-icons.tsx) by the
 * token's `color` instead. Only the draft mark (U+25CC, in every phone font) stays as text.
 */
const PRIVATE_USE = /[\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/gu;

/** Text without private-use code points. */
export const stripPrivateUse = (s: string): string => s.replace(PRIVATE_USE, "");

/** A token with its glyph text dropped (the icon is drawn from `color`); the `#N` token keeps its text. */
export function scrubToken<T extends { kind: string; text: string }>(t: T): T {
  return { ...t, text: t.kind === "id" ? stripPrivateUse(t.text) : "" };
}
