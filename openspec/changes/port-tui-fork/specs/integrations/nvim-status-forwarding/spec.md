## Purpose

An agent running inside a Neovim `:terminal` in a herdr terminal still reports its status, by forwarding OSC 7501 out of Neovim instead of detecting descendant processes (fork commit #1).

## ADDED Requirements

### Requirement: OSC 7501 is forwarded
The Neovim module SHALL forward every OSC 7501 sequence received by a `:terminal` buffer to the outer terminal using the `TermRequest` autocmd and `nvim_ui_send`, unchanged, with its terminator. It SHALL do nothing when Neovim is not inside a herdr terminal.

#### Scenario: Agent reports working
- **WHEN** an agent in nvim's `:terminal` emits `OSC 7501;state=working`
- **THEN** the herdr terminal running nvim shows the agent as working

#### Scenario: Not in herdr
- **WHEN** `HC_TERMINAL_ID` is unset
- **THEN** no autocmd is registered

### Requirement: Status cleared when the inner terminal closes
When a `:terminal` buffer that forwarded OSC 7501 closes, the module SHALL send `OSC 7501;state=clear`.

#### Scenario: Agent exits
- **WHEN** the agent's `:terminal` buffer closes
- **THEN** the herdr terminal no longer shows that agent

### Requirement: Requires Neovim 0.12
The module SHALL check for `nvim_ui_send` and skip forwarding with a single warning on older Neovim.

#### Scenario: Neovim 0.11
- **WHEN** the module loads on Neovim 0.11
- **THEN** it warns once and registers nothing
