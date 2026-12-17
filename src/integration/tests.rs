use std::fs;
use std::path::{Path, PathBuf};

use super::*;

/// A scratch agent folder, removed on drop. Tests pass folders in: none touches the real home.
struct Home(PathBuf);

impl Home {
    fn new(name: &str) -> Home {
        let dir =
            crate::test_tmp().join(format!("herdr-integration-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Home(dir)
    }
    fn path(&self, rel: &str) -> PathBuf {
        self.0.join(rel)
    }
    fn read(&self, rel: &str) -> String {
        fs::read_to_string(self.path(rel)).unwrap()
    }
    fn write(&self, rel: &str, text: &str) {
        let p = self.path(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn claude() -> &'static Agent {
    find("claude").unwrap()
}
fn codex() -> &'static Agent {
    find("codex").unwrap()
}

fn json(text: &str) -> serde_json::Value {
    serde_json::from_str(text).unwrap()
}

/// How many of the file's SessionStart command hooks run Herdr's script.
fn ours(text: &str) -> usize {
    json(text)["hooks"]["SessionStart"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|g| g["hooks"].as_array().unwrap())
        .filter(|h| h["command"].as_str().unwrap().contains("herdr-resume"))
        .count()
}

const TRANSCRIPT: &str = "bash '/home/me/.claude/hooks/herdr-transcript.sh'";

#[test]
fn install_claude_fresh() {
    let home = Home::new("claude-fresh");
    let changed = install(claude(), &home.0).unwrap();
    let script = claude().script_path(&home.0);
    assert!(script.ends_with("hooks/herdr-resume.sh") || cfg!(windows));
    assert_eq!(changed, vec![script.clone(), home.path("settings.json")]);
    assert_eq!(fs::read_to_string(&script).unwrap(), claude().script());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&script).unwrap().permissions().mode() & 0o111,
            0o111
        );
    }
    let settings = json(&home.read("settings.json"));
    let group = &settings["hooks"]["SessionStart"][0];
    assert_eq!(group["hooks"][0]["type"], "command");
    assert_eq!(
        group["hooks"][0]["command"],
        json_edit::hook_command(&script)
    );
    assert_eq!(status(claude(), &home.0), State::Installed);
}

#[test]
fn install_codex_fresh() {
    let home = Home::new("codex-fresh");
    let changed = install(codex(), &home.0).unwrap();
    assert_eq!(changed.len(), 3);
    assert!(home.path("herdr-resume.sh").is_file() || cfg!(windows));
    assert_eq!(ours(&home.read("hooks.json")), 1);
    assert!(
        json(&home.read("hooks.json"))["hooks"]["SessionStart"][0]
            .get("matcher")
            .is_none()
    );
    let config: toml::Table = home.read("config.toml").parse().unwrap();
    assert_eq!(config["features"]["hooks"], toml::Value::Boolean(true));
    assert_eq!(status(codex(), &home.0), State::Installed);
}

#[test]
fn codex_config_keeps_the_users_lines() {
    let home = Home::new("codex-config");
    home.write(
        "config.toml",
        "# mine\nmodel = \"x\"\n\n[features]\n# keep\nother = 1\ncodex_hooks = true\n",
    );
    install(codex(), &home.0).unwrap();
    assert_eq!(
        home.read("config.toml"),
        "# mine\nmodel = \"x\"\n\n[features]\nhooks = true\n# keep\nother = 1\n"
    );
}

#[test]
fn reinstall_is_idempotent_and_updates_the_script() {
    let home = Home::new("reinstall");
    install(claude(), &home.0).unwrap();
    let first = home.read("settings.json");
    home.write("hooks/herdr-resume.sh", "old script\n");
    assert_eq!(status(claude(), &home.0), State::Outdated);
    install(claude(), &home.0).unwrap();
    assert_eq!(home.read("settings.json"), first);
    assert_eq!(ours(&first), 1);
    assert_eq!(
        fs::read_to_string(claude().script_path(&home.0)).unwrap(),
        claude().script()
    );
    assert_eq!(status(claude(), &home.0), State::Installed);
}

#[test]
fn existing_hooks_are_kept_in_order_and_ours_goes_last() {
    let home = Home::new("existing");
    let before = format!(
        "{{\n  \"model\": \"opus\",\n  \"hooks\": {{\n    \"SessionStart\": [\n      {{\"hooks\": [{{\"type\": \"command\", \"command\": \"{TRANSCRIPT}\"}}]}},\n      {{\"hooks\": [{{\"type\": \"command\", \"command\": \"other\"}}]}}\n    ],\n    \"Stop\": []\n  }}\n}}\n"
    );
    home.write("settings.json", &before);
    install(claude(), &home.0).unwrap();
    let after = home.read("settings.json");
    let groups = json(&after)["hooks"]["SessionStart"].clone();
    let groups = groups.as_array().unwrap();
    assert_eq!(groups.len(), 3);
    assert_eq!(groups[0]["hooks"][0]["command"], TRANSCRIPT);
    assert_eq!(groups[1]["hooks"][0]["command"], "other");
    assert!(
        groups[2]["hooks"][0]["command"]
            .as_str()
            .unwrap()
            .contains("herdr-resume")
    );
    assert_eq!(json(&after)["model"], "opus");
    // The user's own text is untouched: only Herdr's entry is added.
    assert!(after.starts_with(before.split("    ],\n").next().unwrap().trim_end()));
    assert!(after.ends_with("\n    ],\n    \"Stop\": []\n  }\n}\n"));
    // Uninstalling gives the original back.
    uninstall(claude(), &home.0).unwrap();
    assert_eq!(json(&home.read("settings.json")), json(&before));
}

#[test]
fn unreadable_settings_fail_naming_the_file_and_change_nothing() {
    for (agent, file) in [(claude(), "settings.json"), (codex(), "hooks.json")] {
        let home = Home::new(&format!("bad-json-{}", agent.name));
        home.write(file, "{ not json");
        let err = install(agent, &home.0).unwrap_err().to_string();
        assert!(err.contains(file), "{err}");
        assert_eq!(home.read(file), "{ not json");
        assert!(!agent.script_path(&home.0).exists());
    }
    let home = Home::new("bad-toml");
    home.write("config.toml", "[features\nhooks = ");
    let err = install(codex(), &home.0).unwrap_err().to_string();
    assert!(err.contains("config.toml"), "{err}");
    assert_eq!(home.read("config.toml"), "[features\nhooks = ");
    assert!(!home.path("hooks.json").exists());
    assert!(!codex().script_path(&home.0).exists());
}

#[test]
fn non_object_settings_fail() {
    let home = Home::new("array");
    home.write("settings.json", "[]");
    assert!(
        install(claude(), &home.0)
            .unwrap_err()
            .to_string()
            .contains("settings.json")
    );
    assert_eq!(home.read("settings.json"), "[]");
}

#[test]
fn uninstall_removes_only_ours() {
    let home = Home::new("uninstall");
    home.write(
        "settings.json",
        &format!("{{\"hooks\":{{\"SessionStart\":[{{\"hooks\":[{{\"type\":\"command\",\"command\":\"{TRANSCRIPT}\"}}]}}]}}}}"),
    );
    install(claude(), &home.0).unwrap();
    let removed = uninstall(claude(), &home.0).unwrap().unwrap();
    assert_eq!(removed.len(), 2);
    assert!(!claude().script_path(&home.0).exists());
    let settings = json(&home.read("settings.json"));
    assert_eq!(
        settings["hooks"]["SessionStart"].as_array().unwrap().len(),
        1
    );
    assert_eq!(ours(&home.read("settings.json")), 0);
    assert_eq!(status(claude(), &home.0), State::NotInstalled);
}

#[test]
fn uninstall_when_not_installed_changes_nothing() {
    let home = Home::new("uninstall-none");
    assert_eq!(uninstall(claude(), &home.0).unwrap(), None);
    home.write("settings.json", "{\n  \"a\": 1\n}\n");
    assert_eq!(uninstall(claude(), &home.0).unwrap(), None);
    assert_eq!(home.read("settings.json"), "{\n  \"a\": 1\n}\n");
}

#[test]
fn status_reports_every_state() {
    let home = Home::new("status");
    let missing = home.path("nope");
    assert_eq!(status(claude(), &missing), State::AgentMissing);
    assert_eq!(status(claude(), &home.0), State::NotInstalled);
    install(claude(), &home.0).unwrap();
    assert_eq!(status(claude(), &home.0), State::Installed);
    home.write("hooks/herdr-resume.sh", "changed");
    assert_eq!(status(claude(), &home.0), State::Outdated);
}

#[test]
fn missing_agent_folder_installs_nothing() {
    let home = Home::new("missing");
    let dir = home.path(".claude");
    let err = install(claude(), &dir).unwrap_err().to_string();
    assert!(
        err.starts_with("claude config directory not found"),
        "{err}"
    );
    assert!(!dir.exists());
}

#[test]
fn unknown_agent_lists_the_supported_ones() {
    let err = find("foo").err().unwrap();
    assert!(err.contains("claude") && err.contains("codex"), "{err}");
    let args = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    assert_eq!(run_inner(&args(&["install", "foo"])).unwrap_err().0, 2);
    assert_eq!(run_inner(&args(&["install"])).unwrap_err().0, 2);
    assert_eq!(run_inner(&args(&["status", "--bogus"])).unwrap_err().0, 2);
}

#[test]
fn config_dir_follows_the_environment_variable() {
    // Only this test touches CLAUDE_CONFIG_DIR.
    let home = Home::new("env");
    unsafe { std::env::set_var("CLAUDE_CONFIG_DIR", &home.0) };
    let dir = claude().dir().unwrap();
    unsafe { std::env::remove_var("CLAUDE_CONFIG_DIR") };
    assert_eq!(dir, home.0);
}

#[test]
fn compact_json_stays_compact() {
    let home = Home::new("compact");
    home.write("settings.json", "{\"a\":1}");
    install(claude(), &home.0).unwrap();
    let after = home.read("settings.json");
    assert!(!after.contains('\n'), "{after}");
    assert_eq!(ours(&after), 1);
}

/// The hook scripts, run by `sh` with a fake `hc` that records its arguments.
#[cfg(unix)]
mod scripts {
    use super::*;
    use std::io::Write;
    use std::os::unix::fs::symlink;
    use std::process::{Command, Stdio};

    struct Run {
        code: i32,
        stdout: String,
        stderr: String,
        hc_args: Option<Vec<String>>,
    }

    fn tool(name: &str) -> Option<PathBuf> {
        let path = std::env::var_os("PATH")?;
        std::env::split_paths(&path)
            .map(|d| d.join(name))
            .find(|p| p.is_file())
    }

    /// Runs the agent's script. PATH holds only `cat`, the chosen parser and, when
    /// `with_hc`, the fake `hc`: the script works with nothing else.
    fn run(
        agent: &Agent,
        tag: &str,
        token: bool,
        with_hc: bool,
        parser: &str,
        input: &str,
    ) -> Option<Run> {
        run_with(agent, tag, token, with_hc, parser, input, &[])
    }

    fn run_with(
        agent: &Agent,
        tag: &str,
        token: bool,
        with_hc: bool,
        parser: &str,
        input: &str,
        env: &[(&str, &str)],
    ) -> Option<Run> {
        let home = Home::new(&format!("script-{tag}"));
        let bin = home.path("bin");
        fs::create_dir_all(&bin).unwrap();
        for t in ["cat", parser] {
            let link = bin.join(t);
            if !link.exists() {
                symlink(tool(t)?, link).unwrap();
            }
        }
        let log = home.path("hc-args");
        if with_hc {
            home.write("bin/hc", &format!("#!/bin/sh\ncase \" $* \" in *\" --session \"*) [ -n \"$HC_REJECT_SESSION\" ] && exit 2;; esac\nfor a in \"$@\"; do printf '%s\\n' \"$a\"; done > '{}'\necho noise\necho noise >&2\n", log.display()));
            fs::set_permissions(
                bin.join("hc"),
                std::os::unix::fs::PermissionsExt::from_mode(0o755),
            )
            .unwrap();
        }
        home.write("script.sh", agent.script());
        let mut cmd = Command::new("/bin/sh");
        cmd.arg(home.path("script.sh"))
            .env_clear()
            .env("PATH", &bin)
            .env("HOME", &home.0)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if token {
            cmd.env("OSC7577_TOKEN", "t");
        }
        cmd.envs(env.iter().copied());
        let mut child = cmd.spawn().unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(input.as_bytes())
            .unwrap();
        let out = child.wait_with_output().unwrap();
        Some(Run {
            code: out.status.code().unwrap(),
            stdout: String::from_utf8_lossy(&out.stdout).into(),
            stderr: String::from_utf8_lossy(&out.stderr).into(),
            hc_args: fs::read_to_string(&log)
                .ok()
                .map(|s| s.lines().map(String::from).collect()),
        })
    }

    const INPUT: &str = r#"{"session_id":"abc-123","cwd":"/work/repo","hook_event_name":"SessionStart","source":"startup"}"#;

    fn strs(a: &[&str]) -> Option<Vec<String>> {
        Some(a.iter().map(|s| s.to_string()).collect())
    }

    fn silent(r: &Run) {
        assert_eq!(r.code, 0);
        assert_eq!(r.stdout, "");
        assert_eq!(r.stderr, "");
    }

    #[test]
    fn reports_with_the_right_arguments() {
        for parser in ["jq", "python3"] {
            let Some(r) = run(
                claude(),
                &format!("claude-{parser}"),
                true,
                true,
                parser,
                INPUT,
            ) else {
                continue;
            };
            silent(&r);
            assert_eq!(
                r.hc_args,
                strs(&[
                    "resume",
                    "report",
                    "--session",
                    "claude:abc-123",
                    "--owner",
                    "claude",
                    "--owner",
                    "node",
                    "--cwd",
                    "/work/repo",
                    "--",
                    "claude",
                    "--resume",
                    "abc-123"
                ]),
                "{parser}"
            );
            let Some(r) = run(
                codex(),
                &format!("codex-{parser}"),
                true,
                true,
                parser,
                INPUT,
            ) else {
                continue;
            };
            silent(&r);
            assert_eq!(
                r.hc_args,
                strs(&[
                    "resume",
                    "report",
                    "--session",
                    "codex:abc-123",
                    "--owner",
                    "codex",
                    "--cwd",
                    "/work/repo",
                    "--",
                    "codex",
                    "resume",
                    "abc-123"
                ]),
                "{parser}"
            );
        }
    }

    #[test]
    fn an_older_hc_that_rejects_session_still_gets_the_plain_report() {
        for (agent, name, tail) in [
            (claude(), "claude", ["claude", "--resume"]),
            (codex(), "codex", ["codex", "resume"]),
        ] {
            let r = run_with(agent, &format!("old-{name}"), true, true, "jq", INPUT, &[("HC_REJECT_SESSION", "1")]).unwrap();
            silent(&r);
            let args = r.hc_args.unwrap();
            assert!(!args.contains(&"--session".to_string()), "{name}: {args:?}");
            assert_eq!(&args[..2], ["resume", "report"]);
            assert_eq!(&args[args.len() - 3..], [tail[0], tail[1], "abc-123"], "{name}");
            assert!(args.contains(&"--cwd".to_string()));
        }
    }

    #[test]
    fn keeps_the_config_folder_the_session_lives_in() {
        let r = run_with(
            claude(),
            "ccd",
            true,
            true,
            "jq",
            INPUT,
            &[("CLAUDE_CONFIG_DIR", "/c/d")],
        )
        .unwrap();
        silent(&r);
        assert_eq!(
            r.hc_args,
            strs(&[
                "resume",
                "report",
                "--session",
                "claude:abc-123",
                "--owner",
                "claude",
                "--owner",
                "node",
                "--cwd",
                "/work/repo",
                "--",
                "env",
                "CLAUDE_CONFIG_DIR=/c/d",
                "claude",
                "--resume",
                "abc-123"
            ])
        );
        let r = run_with(
            codex(),
            "chome",
            true,
            true,
            "jq",
            INPUT,
            &[("CODEX_HOME", "/x/codex")],
        )
        .unwrap();
        silent(&r);
        assert_eq!(
            r.hc_args,
            strs(&[
                "resume",
                "report",
                "--session",
                "codex:abc-123",
                "--owner",
                "codex",
                "--cwd",
                "/work/repo",
                "--",
                "env",
                "CODEX_HOME=/x/codex",
                "codex",
                "resume",
                "abc-123"
            ])
        );
        // A relative folder would mean something else in the resumed agent's folder: left out.
        let r = run_with(
            claude(),
            "ccdrel",
            true,
            true,
            "jq",
            INPUT,
            &[("CLAUDE_CONFIG_DIR", "rel")],
        )
        .unwrap();
        assert_eq!(
            r.hc_args.unwrap()[11..],
            strs(&["claude", "--resume", "abc-123"]).unwrap()
        );
    }

    #[test]
    fn leaves_out_a_missing_or_relative_cwd() {
        for (tag, input) in [
            ("nocwd", r#"{"session_id":"s1"}"#),
            ("relcwd", r#"{"session_id":"s1","cwd":"rel/dir"}"#),
        ] {
            let r = run(codex(), tag, true, true, "jq", input).unwrap();
            silent(&r);
            assert_eq!(
                r.hc_args,
                strs(&[
                    "resume", "report", "--session", "codex:s1", "--owner", "codex", "--", "codex", "resume", "s1"
                ]),
                "{tag}"
            );
        }
    }

    #[test]
    fn leaves_the_herdr_check_to_hc() {
        // Without a token of its own the hook still asks hc, which reads the agent's
        // (Codex cleans hooks' environment) and does nothing outside Herdr.
        for agent in [claude(), codex()] {
            let r = run(
                agent,
                &format!("notoken-{}", agent.name),
                false,
                true,
                "jq",
                INPUT,
            )
            .unwrap();
            silent(&r);
            assert_eq!(r.hc_args.unwrap()[..3], strs(&["resume", "report", "--session"]).unwrap());
        }
    }

    #[test]
    fn stays_silent_when_it_cannot_report() {
        // No hc, no JSON parser, malformed input, no session id, an option-like id.
        let r = run(claude(), "nohc", true, false, "jq", INPUT).unwrap();
        silent(&r);
        let r = run(claude(), "noparser", true, true, "cat", INPUT).unwrap();
        silent(&r);
        assert_eq!(r.hc_args, None);
        for (tag, input) in [
            ("bad", "not json"),
            ("empty", ""),
            ("nosession", r#"{"cwd":"/x"}"#),
            ("dash", r#"{"session_id":"--x"}"#),
        ] {
            let r = run(claude(), tag, true, true, "jq", input).unwrap();
            silent(&r);
            assert_eq!(r.hc_args, None, "{tag}");
        }
    }
}

#[test]
fn a_new_hooks_file_is_pretty_printed() {
    let home = Home::new("pretty");
    install(codex(), &home.0).unwrap();
    assert!(
        home.read("hooks.json").starts_with("{\n  \"hooks\": {\n"),
        "{}",
        home.read("hooks.json")
    );
}
