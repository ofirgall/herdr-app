# Design

## Context

`padding_runs` (`src/terminal.rs`) walks each grid edge and paints padding runs from the edge cells' backgrounds, using `BAND_CELLS` (4) consecutive cells along or inward as evidence of a band, a continuation rule for short accents, and a `corners` array so that a top/bottom continuation colors the side stubs at the corners. It only reads `Cell::bg`. `vt::Cell` also exposes `text` (the cell's grapheme, empty for blanks and wide-character tails), which is enough to recognise separator glyphs.

## Goals / Non-Goals

**Goals:** an edge row drawn with Powerline separators gets the base fill on that edge; everything else in `padding_runs` is unchanged.

**Non-Goals:** extending the caps' shapes into the padding (they are glyphs and cannot be stretched); changing `padding_background`, the base-color choice; handling bars drawn with other shaped glyphs (half circles U+25D6/U+25D7, block elements).

## Decisions

- **Per edge, top and bottom only.** Only the edge whose row holds the glyphs falls back; a plain tab line on the other edge keeps its band. Separators join sections along a row, so they only make the top/bottom extension look wrong. Left/right are left as they are: their stubs beside the bar row come from the cells at the row's ends (usually a cap on the editor background, which is the base) and from the corners, which the fallback edge no longer feeds. Alternative (drop all padding colors when any edge has separators) was rejected: it changes edges that look fine.
- **Range U+E0B0–U+E0D7.** This is the Powerline separator block plus Nerd Fonts' Powerline Extra separators (arrows, rounded caps, slants, flames, pixels, waveform, trapezoids, inverted triangles). U+E0A0–U+E0A3 (branch, line number, lock) are excluded: they are inline icons that appear in plain bars and are not section joins. The first char of `Cell::text` is checked.
- **Fallback means base, corners untouched.** The edge is painted as one base run (nothing when the base is the default background, as before). Its corner slots stay unset, so the side edges compute their corner cells by their own rule.

## Risks / Trade-offs

- [A plain bar with a single decorative separator loses its padding band] → acceptable: the bar is drawn with shaped glyphs, and the base fill is the look padding had before bands existed.
- [Bubble bars made with non-PUA glyphs (◖◗) are still extended] → out of scope; can be added to the set later without changing the rule.
