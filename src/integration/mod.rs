//! `herdr-app integration install|uninstall <agent>` and `integration status [--json]`:
//! a SessionStart hook that tells the core how to resume an agent's conversation
//! (`hc resume report`), so its pane comes back in it after a reboot or crash.
//! Runs from a shell and never opens a window.

mod codex_config;
mod json_edit;
#[cfg(test)]
mod tests;

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use json_edit::Hook;

struct Agent {
    name: &'static str,
    /// Environment variable that moves the agent's config folder, and the default under home.
    dir_env: &'static str,
    dir_home: &'static str,
    /// The script's folder under the config folder ("" for the folder itself).
    script_dir: &'static str,
    /// The hooks file under the config folder.
    hooks_file: &'static str,
    /// Claude filters SessionStart by source; Codex has no matcher.
    matcher: Option<&'static str>,
    /// Codex ignores hooks unless config.toml enables them.
    needs_config_toml: bool,
    sh: &'static str,
    ps1: &'static str,
}

const AGENTS: &[Agent] = &[
    Agent {
        name: "claude",
        dir_env: "CLAUDE_CONFIG_DIR",
        dir_home: ".claude",
        script_dir: "hooks",
        hooks_file: "settings.json",
        matcher: Some("^(startup|resume|clear|compact|fork)$"),
        needs_config_toml: false,
        sh: include_str!("assets/claude/herdr-resume.sh"),
        ps1: include_str!("assets/claude/herdr-resume.ps1"),
    },
    Agent {
        name: "codex",
        dir_env: "CODEX_HOME",
        dir_home: ".codex",
        script_dir: "",
        hooks_file: "hooks.json",
        matcher: None,
        needs_config_toml: true,
        sh: include_str!("assets/codex/herdr-resume.sh"),
        ps1: include_str!("assets/codex/herdr-resume.ps1"),
    },
];

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum State {
    Installed,
    Outdated,
    NotInstalled,
    AgentMissing,
}

impl State {
    fn text(self) -> &'static str {
        match self {
            State::Installed => "installed",
            State::Outdated => "outdated",
            State::NotInstalled => "not installed",
            State::AgentMissing => "agent missing",
        }
    }
}

impl Agent {
    fn script(&self) -> &'static str {
        // The .ps1 twin: PowerShell is what Windows hooks run.
        if cfg!(windows) { self.ps1 } else { self.sh }
    }

    fn script_path(&self, dir: &Path) -> PathBuf {
        let name = if cfg!(windows) {
            "herdr-resume.ps1"
        } else {
            "herdr-resume.sh"
        };
        if self.script_dir.is_empty() {
            dir.join(name)
        } else {
            dir.join(self.script_dir).join(name)
        }
    }

    fn hook<'a>(&self, script: &'a Path) -> Hook<'a> {
        Hook {
            path: script,
            matcher: self.matcher,
        }
    }

    fn dir(&self) -> io::Result<PathBuf> {
        if let Some(dir) = std::env::var_os(self.dir_env).filter(|v| !v.is_empty()) {
            return Ok(PathBuf::from(dir));
        }
        let home = std::env::var_os("HOME")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .filter(|v| !v.is_empty())
            .ok_or_else(|| io::Error::other("no home folder (HOME is not set)"))?;
        Ok(PathBuf::from(home).join(self.dir_home))
    }
}

fn read_or_empty(path: &Path) -> io::Result<String> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(text),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(io::Error::other(format!(
            "cannot read {}: {e}",
            path.display()
        ))),
    }
}

fn check_toml(content: &str, path: &Path) -> io::Result<()> {
    content
        .parse::<toml::Table>()
        .map(drop)
        .map_err(|e| io::Error::other(format!("failed to parse {}: {e}", path.display())))
}

/// The edited hooks file. A missing or empty one is written fresh, pretty-printed.
fn edit_hooks(old: &str, path: &Path, hook: &Hook) -> io::Result<String> {
    if !old.trim().is_empty() {
        return json_edit::install(old, path, hook);
    }
    let fresh: serde_json::Value = serde_json::from_str(&json_edit::install("{}", path, hook)?)?;
    Ok(serde_json::to_string_pretty(&fresh)? + "\n")
}

/// Writes the script and registers it. Every file is read and checked before the
/// first write, so a file that cannot be parsed leaves the agent's folder as it was.
fn install(agent: &Agent, dir: &Path) -> io::Result<Vec<PathBuf>> {
    if !dir.is_dir() {
        return Err(io::Error::other(format!(
            "{} config directory not found at {}",
            agent.name,
            dir.display()
        )));
    }
    let script = agent.script_path(dir);
    let hooks_path = dir.join(agent.hooks_file);
    let hooks_old = read_or_empty(&hooks_path)?;
    let hooks_new = edit_hooks(&hooks_old, &hooks_path, &agent.hook(&script))?;
    let config_path = dir.join("config.toml");
    let config = if agent.needs_config_toml {
        let old = read_or_empty(&config_path)?;
        check_toml(&old, &config_path)?;
        let new = codex_config::build_codex_config_with_hooks(&old);
        check_toml(&new, &config_path)?;
        Some((old, new))
    } else {
        None
    };

    let mut changed = Vec::new();
    if let Some(parent) = script.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&script, agent.script())?;
    make_executable(&script)?;
    changed.push(script);
    if hooks_new != hooks_old {
        fs::write(&hooks_path, hooks_new)?;
    }
    changed.push(hooks_path);
    if let Some((old, new)) = config {
        if new != old {
            fs::write(&config_path, new)?;
            changed.push(config_path);
        }
    }
    Ok(changed)
}

/// Removes the hook entry and the script; `None` if nothing of Herdr's was there.
fn uninstall(agent: &Agent, dir: &Path) -> io::Result<Option<Vec<PathBuf>>> {
    let script = agent.script_path(dir);
    let hooks_path = dir.join(agent.hooks_file);
    let old = read_or_empty(&hooks_path)?;
    let new = if old.trim().is_empty() {
        old.clone()
    } else {
        json_edit::uninstall(&old, &hooks_path, &agent.hook(&script))?
    };
    let mut changed = Vec::new();
    if new != old {
        fs::write(&hooks_path, new)?;
        changed.push(hooks_path);
    }
    match fs::remove_file(&script) {
        Ok(()) => changed.push(script),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    Ok((!changed.is_empty()).then_some(changed))
}

fn status(agent: &Agent, dir: &Path) -> State {
    if !dir.is_dir() {
        return State::AgentMissing;
    }
    let script = agent.script_path(dir);
    let installed_script = fs::read_to_string(&script).ok();
    let registered = fs::read_to_string(dir.join(agent.hooks_file))
        .is_ok_and(|c| json_edit::is_registered(&c, &agent.hook(&script)));
    match (installed_script, registered) {
        (None, false) => State::NotInstalled,
        (Some(s), true) if s == agent.script() => State::Installed,
        _ => State::Outdated,
    }
}

fn make_executable(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o755))?;
    }
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

fn find(name: &str) -> Result<&'static Agent, String> {
    AGENTS.iter().find(|a| a.name == name).ok_or_else(|| {
        let names: Vec<_> = AGENTS.iter().map(|a| a.name).collect();
        format!("unknown agent {name:?}; supported: {}", names.join(", "))
    })
}

const USAGE: &str = "usage: herdr-app integration install|uninstall <claude|codex>\n       herdr-app integration status [--json]";

/// `args` is what follows `integration`. Returns the exit code.
pub fn run(args: &[String]) -> i32 {
    match run_inner(args) {
        Ok(()) => 0,
        Err((code, message)) => {
            eprintln!("herdr-app: {message}");
            code
        }
    }
}

fn run_inner(args: &[String]) -> Result<(), (i32, String)> {
    let usage = || (2, USAGE.to_string());
    let fail = |e: io::Error| (1, e.to_string());
    match args.first().map(String::as_str) {
        Some("status") => {
            let json = match args.get(1).map(String::as_str) {
                None => false,
                Some("--json") if args.len() == 2 => true,
                _ => return Err(usage()),
            };
            let rows: Vec<_> = AGENTS
                .iter()
                .map(|a| {
                    (
                        a.name,
                        a.dir().map_or(State::AgentMissing, |d| status(a, &d)),
                    )
                })
                .collect();
            if json {
                let list: Vec<_> = rows
                    .iter()
                    .map(|(name, state)| serde_json::json!({"agent": name, "status": state.text()}))
                    .collect();
                println!("{}", serde_json::Value::Array(list));
            } else {
                for (name, state) in rows {
                    println!("{name}: {}", state.text());
                }
            }
            Ok(())
        }
        Some(verb @ ("install" | "uninstall")) => {
            let [_, name] = args else { return Err(usage()) };
            let agent = find(name).map_err(|m| (2, m))?;
            let dir = agent.dir().map_err(fail)?;
            if verb == "install" {
                for path in install(agent, &dir).map_err(fail)? {
                    println!("wrote {}", path.display());
                }
            } else {
                match uninstall(agent, &dir).map_err(fail)? {
                    Some(paths) => paths
                        .iter()
                        .for_each(|p| println!("updated {}", p.display())),
                    None => println!("{} integration not installed", agent.name),
                }
            }
            Ok(())
        }
        _ => Err(usage()),
    }
}
