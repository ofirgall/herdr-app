# Proposal

## Why

After a reboot, logout or core crash, herdr-tui brings each agent pane back
into its own conversation (`claude --resume <id>`). Herdr 2 brings the pane
back as a plain shell in its last folder. herdr-core can already resume any
program that reports itself with OSC 7577 (`hc keep`, `src/resume.rs`), but
only pi sends that report. Claude Code and Codex never do, so their
conversations are lost to the user on every restart. We own forks of both
herdr-app and herdr-core, so we can close the gap end to end instead of
working around it in dotfiles.

## What Changes

- **herdr-core: `hc resume` command.** `hc resume report [--owner NAME | --pid P] [--cwd DIR] -- ARGV...`
  and `hc resume clear` send a signed OSC 7577 report for a process in the
  calling terminal. They read `OSC7577_TOKEN`, compute the MAC, and write the
  frame to the controlling terminal, not to stdout. `--owner` finds the
  nearest ancestor with that executable name, so a hook can report on behalf
  of the agent that ran it. Hooks no longer have to reimplement the base64,
  MAC and framing, and the same command works on Windows.
- **herdr-core: resume wrappers.** New `config.toml` keys:
  - `resume_prefix`: command words placed before every resume command.
  - `resume_executable`: per program, words that replace argv[0], e.g.
    `claude = ["cswap", "run", "--"]`.

  Both are applied when the resume launches, so they cover agents that
  report through hooks and programs that report natively (pi).
- **herdr-core: spaced resumes.** New `resume_spacing` (seconds, default 0.1).
  When several kept terminals resume at once, core starts their resume
  commands one after another at that interval. Today it starts them all in
  the same instant. Terminals that come back as plain shells are not delayed.
- **herdr-app: agent integrations.**
  `herdr-app integration install|uninstall|status <agent>` for `claude` and
  `codex`. Install writes a small `SessionStart` hook that runs
  `hc resume report --owner <agent> -- <agent> <resume args> <session id>`,
  and registers it in the agent's settings file without disturbing other
  entries. Nothing is installed without the command. Hooks are a no-op
  outside a Herdr terminal.
- **herdr-app docs.** `defaults/AGENTS.md` (the "lost terminal" paragraph near
  line 151) and `src/SKILL.md` describe OSC 7577 resume, the integrations,
  and the new core keys. The current text says the original command "is never
  run again", which is already wrong for pi.

## Capabilities

### New Capabilities

- `program-resume`: herdr-core reporting and launching program resumes after
  a lost terminal. Covers the `hc resume` report/clear command, resume
  wrappers, and spaced resume launches.
- `agent-integrations`: herdr-app installing, removing and reporting agent
  hooks that register an agent's conversation for resume.

### Modified Capabilities

None. The only existing spec is `mobile-web`, which this change does not touch.

## Impact

- **herdr-core** (fork): `src/cli.rs` (`Resume` subcommand), new
  `src/resume/report.rs` (signing and framing shared with
  `resume/protocol.rs`), `src/config.rs` (three keys), `src/resume/launch.rs`
  (wrappers), `src/kept.rs` (spacing), `src/SKILL.md`, `docs/commands.md`,
  and tests in `tests/resume.rs`.
- **herdr-app**: a new `integration` CLI subcommand, hook assets for Claude
  and Codex (ported from herdr-tui's `src/integration`, including its
  format-preserving editing of `settings.json`), `defaults/AGENTS.md`,
  `src/SKILL.md`, and `docs/commands.md`.
- **User files**: `~/.claude/settings.json` and Codex's hooks config change
  only through the install command. The personal `~/.claude/hooks/herdr-transcript.sh`
  is unaffected.
- **Compatibility**: everything is additive. Without the new config keys,
  core behaves as today except that simultaneous resumes are 0.1 s apart.
  The wire protocol (OSC 7577) is unchanged.
- **Upstream**: if these changes are offered upstream, Can reviews them,
  per `AGENTS.md`.
