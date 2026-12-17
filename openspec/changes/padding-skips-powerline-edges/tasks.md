# Tasks

## 1. Padding rule

- [x] 1.1 In `padding_runs` (`src/terminal.rs`), give a top or bottom edge whose row contains a glyph in U+E0B0–U+E0D7 the base fill along its whole length without feeding the corners; verify with `cargo test --locked padding`
- [x] 1.2 Add tests next to the existing padding tests: a bubble statusline bottom row (the real lualine capture) is not extended; a plain colored bottom bar (also one with the U+E0A0 branch icon) still is; a plain top tab line and the left/right edges are unaffected; verify they fail before 1.1 and pass after
- [x] 1.3 Describe the exception under `terminal_padding` in `defaults/AGENTS.md`; verify `cargo test --locked` (which checks the guide) passes

## 2. Verification

- [x] 2.1 Run `cargo test --locked -p herdr-app` (the Rust half of `just test`) and `cargo clippy --locked -p herdr-app --all-targets`; tests pass and the change adds no new warnings
