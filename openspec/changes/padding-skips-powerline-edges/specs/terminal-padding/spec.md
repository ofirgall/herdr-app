## ADDED Requirements

### Requirement: Colored bands reach the padding
On the alternate screen in a tab pane with a square frame, the padding around the grid SHALL take the base fill (a single color covering most of the screen, or the terminal's default background), except where a different color runs for four or more consecutive cells along an edge or straight inward from it; there the padding next to those cells SHALL take that color. A short colored accent inside such a band or at its end SHALL leave the band continuous.

#### Scenario: Plain colored bottom bar
- **WHEN** the bottom row is a status bar filled with one color different from the base and contains no Powerline separator glyphs
- **THEN** the bottom padding takes the bar's color along its whole width

#### Scenario: Short highlight
- **WHEN** a color different from the base covers fewer than four cells along an edge and does not run four cells inward
- **THEN** the padding next to those cells keeps the base fill

### Requirement: Edges drawn with Powerline separators keep the base fill
When the grid's top or bottom row contains a Powerline separator glyph (U+E0B0–U+E0D7, the arrow, rounded, slanted and decorative separators of Powerline and Nerd Fonts), the padding on that edge SHALL take the base fill along its whole length, including its corners, instead of extending the row's colored sections. The other edges SHALL be filled by the usual rule.

#### Scenario: Bubble statusline on the bottom row
- **WHEN** the bottom row is a lualine "bubbles" statusline: colored sections such as " NORMAL ", a branch and a file name, joined and capped by rounded separator glyphs drawn on the editor background
- **THEN** the bottom padding takes the base fill along its whole width, with no section color under the pills

#### Scenario: Other edges are unaffected
- **WHEN** the bottom row holds a bubble statusline and the top row is a plain colored tab line
- **THEN** the top padding still takes the tab line's color, and the left and right padding beside the other rows is filled as before

#### Scenario: Branch icon in a plain bar
- **WHEN** a plain colored bottom bar contains a Powerline icon outside the separator range, such as the branch symbol U+E0A0
- **THEN** the bottom padding still takes the bar's color
