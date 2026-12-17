//! Format-preserving edits of an agent's hooks file (Claude's `settings.json`,
//! Codex's `hooks.json`): Herdr's `SessionStart` entry is added, replaced or
//! removed; everything else keeps its bytes. Ported from herdr-tui.

use std::collections::HashSet;
use std::io;
use std::path::Path;

use jsonc_parser::ast::{Array as AstArray, Object as AstObject, Value as AstValue};
use jsonc_parser::common::Ranged;
use jsonc_parser::cst::{CstInputValue, CstNode, CstObject, CstRootNode};
use jsonc_parser::{CollectOptions, ParseOptions, json, parse_to_ast};
use serde_json::{Map, Value, json as serde_json_value};

/// Herdr's hook: the script, recognized by its path in a command, and the
/// `SessionStart` matcher (Claude filters by session source, Codex has none).
pub(crate) struct Hook<'a> {
    pub path: &'a Path,
    pub matcher: Option<&'a str>,
}

const EVENT: &str = "SessionStart";
const TIMEOUT: u64 = 10;

/// The command the agent runs for the script (`bash '<path>'`; PowerShell on Windows).
pub(crate) fn hook_command(path: &Path) -> String {
    let path = path.display().to_string();
    // Windows has no bash by default; the .ps1 twin runs through PowerShell.
    if cfg!(windows) {
        format!(
            "powershell -NoProfile -ExecutionPolicy Bypass -File \"{}\"",
            path.replace('"', "\\\"")
        )
    } else {
        format!("bash '{}'", path.replace('\'', "'\"'\"'"))
    }
}

/// Whether a hook command entry is Herdr's: a command that names the script path.
fn is_ours(entry: &Value, hook: &Hook) -> bool {
    entry.get("type").and_then(Value::as_str) == Some("command")
        && entry
            .get("command")
            .and_then(Value::as_str)
            .is_some_and(|c| c.contains(&hook.path.display().to_string()))
}

/// Whether the file has a Herdr entry.
pub(crate) fn is_registered(content: &str, hook: &Hook) -> bool {
    let Ok(value) = serde_json::from_str::<Value>(content) else {
        return false;
    };
    value
        .pointer(&format!("/hooks/{EVENT}"))
        .and_then(Value::as_array)
        .is_some_and(|groups| {
            groups.iter().any(|g| {
                g.get("hooks")
                    .and_then(Value::as_array)
                    .is_some_and(|hs| hs.iter().any(|h| is_ours(h, hook)))
            })
        })
}

fn ensure_hooks_object<'a>(
    settings: &'a mut Value,
    path: &Path,
) -> io::Result<&'a mut Map<String, Value>> {
    let root = settings.as_object_mut().ok_or_else(|| {
        io::Error::other(format!(
            "hook settings at {} must be a JSON object",
            path.display()
        ))
    })?;
    root.entry("hooks")
        .or_insert_with(|| serde_json_value!({}))
        .as_object_mut()
        .ok_or_else(|| {
            io::Error::other(format!(
                "hook settings hooks at {} must be a JSON object",
                path.display()
            ))
        })
}

pub(crate) fn install(content: &str, settings_path: &Path, hook: &Hook) -> io::Result<String> {
    let original = parse_value(content, settings_path)?;
    let mut desired = original.clone();
    let hooks = ensure_hooks_object(&mut desired, settings_path)?;
    let canonical = canonical_hook_value(hook);
    remove_value_event_commands(hooks, hook, Some(&canonical))?;
    let entries = hooks
        .entry(EVENT.to_string())
        .or_insert_with(|| Value::Array(Vec::new()))
        .as_array_mut()
        .ok_or_else(|| io::Error::other(format!("hook entries for {EVENT} must be an array")))?;
    if !entries.contains(&canonical) {
        entries.push(canonical);
    }
    if desired == original {
        return Ok(content.to_string());
    }
    rewrite(content, settings_path, hook, EditKind::Install, &desired)
}

pub(crate) fn uninstall(content: &str, settings_path: &Path, hook: &Hook) -> io::Result<String> {
    let original = parse_value(content, settings_path)?;
    let mut desired = original.clone();
    let Some(hooks) = desired.get_mut("hooks").and_then(Value::as_object_mut) else {
        return Ok(content.to_string());
    };
    if !remove_value_event_commands(hooks, hook, None)? {
        return Ok(content.to_string());
    }
    rewrite(content, settings_path, hook, EditKind::Uninstall, &desired)
}

/// Removes Herdr's command entries (and groups left empty). With `canonical`, the
/// first group equal to it stays, so a current install changes nothing.
fn remove_value_event_commands(
    hooks: &mut Map<String, Value>,
    hook: &Hook,
    canonical: Option<&Value>,
) -> io::Result<bool> {
    let Some(entries_value) = hooks.get_mut(EVENT) else {
        return Ok(false);
    };
    let entries = entries_value
        .as_array_mut()
        .ok_or_else(|| io::Error::other(format!("hook entries for {EVENT} must be an array")))?;
    let mut removed = false;
    let mut canonical_preserved = false;
    entries.retain_mut(|entry| {
        if !canonical_preserved && canonical.is_some_and(|c| entry == c) {
            canonical_preserved = true;
            return true;
        }
        let Some(command_entries) = entry.get_mut("hooks").and_then(Value::as_array_mut) else {
            return true;
        };
        let before = command_entries.len();
        command_entries.retain(|e| !is_ours(e, hook));
        removed |= command_entries.len() != before;
        !command_entries.is_empty()
    });
    if entries.is_empty() && canonical.is_none() {
        hooks.remove(EVENT);
    }
    Ok(removed)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum EditKind {
    Install,
    Uninstall,
}

fn rewrite(
    content: &str,
    settings_path: &Path,
    hook: &Hook,
    kind: EditKind,
    desired: &Value,
) -> io::Result<String> {
    let root = CstRootNode::parse(content, &strict_parse_options()).map_err(|err| {
        io::Error::other(format!(
            "failed to parse {}: {err}",
            settings_path.display()
        ))
    })?;
    let root_value = root.value().ok_or_else(|| {
        io::Error::other(format!(
            "hook settings at {} must be a JSON object",
            settings_path.display()
        ))
    })?;
    reject_duplicate_keys(&root_value, settings_path)?;
    let root_object = root_value.as_object().ok_or_else(|| {
        io::Error::other(format!(
            "hook settings at {} must be a JSON object",
            settings_path.display()
        ))
    })?;

    let hooks = match root_object.get("hooks") {
        Some(property) => property.object_value().ok_or_else(|| {
            io::Error::other(format!(
                "hook settings hooks at {} must be a JSON object",
                settings_path.display()
            ))
        })?,
        None if kind == EditKind::Install
            && direct_children_are_compact(&root_object.children()) =>
        {
            let updated = append_hooks_property_compact(content, hook, settings_path)?;
            return verify_updated(updated, settings_path, desired);
        }
        None if kind == EditKind::Install => root_object
            .append("hooks", CstInputValue::Object(Vec::new()))
            .object_value()
            .ok_or_else(|| io::Error::other("failed to create hook settings hooks object"))?,
        None => return Ok(content.to_string()),
    };

    let canonical = canonical_hook_value(hook);
    let canonical_preserved =
        remove_event_commands(&hooks, hook, kind == EditKind::Install, &canonical)?;

    if kind == EditKind::Install && !canonical_preserved {
        match hooks.get("SessionStart") {
            Some(property) => {
                let session_start = property.array_value().ok_or_else(|| {
                    io::Error::other("hook entries for SessionStart must be an array")
                })?;
                if direct_children_are_compact(&session_start.children()) {
                    let updated =
                        append_session_entry_compact(&root.to_string(), hook, settings_path)?;
                    return verify_updated(updated, settings_path, desired);
                }
                session_start.append(canonical_hook_input(hook));
            }
            None if direct_children_are_compact(&hooks.children()) => {
                let updated =
                    append_session_property_compact(&root.to_string(), hook, settings_path)?;
                return verify_updated(updated, settings_path, desired);
            }
            None => {
                let session_start = hooks
                    .append("SessionStart", CstInputValue::Array(Vec::new()))
                    .array_value()
                    .ok_or_else(|| io::Error::other("failed to create SessionStart hook array"))?;
                session_start.append(canonical_hook_input(hook));
            }
        }
    }

    verify_updated(root.to_string(), settings_path, desired)
}

fn remove_event_commands(
    hooks: &CstObject,
    hook: &Hook,
    installing: bool,
    canonical: &Value,
) -> io::Result<bool> {
    let Some(event_property) = hooks.get(EVENT) else {
        return Ok(false);
    };
    let entries = event_property
        .array_value()
        .ok_or_else(|| io::Error::other(format!("hook entries for {EVENT} must be an array")))?;
    let mut canonical_preserved = false;

    for entry in entries.elements() {
        if installing && !canonical_preserved && entry.to_serde_value().as_ref() == Some(canonical)
        {
            canonical_preserved = true;
            continue;
        }
        let Some(entry_object) = entry.as_object() else {
            continue;
        };
        let Some(command_entries) = entry_object.get("hooks").and_then(|p| p.array_value()) else {
            continue;
        };
        for command_entry in command_entries.elements() {
            if command_entry
                .to_serde_value()
                .is_some_and(|v| is_ours(&v, hook))
            {
                command_entry.remove();
            }
        }
        if command_entries.elements().is_empty() {
            entry.remove();
        }
    }

    if entries.elements().is_empty() && !installing {
        event_property.remove();
    }
    Ok(canonical_preserved)
}

fn canonical_hook_value(hook: &Hook) -> Value {
    let mut group = Map::new();
    if let Some(matcher) = hook.matcher {
        group.insert("matcher".into(), Value::String(matcher.into()));
    }
    group.insert(
        "hooks".into(),
        serde_json_value!([{"type": "command", "command": hook_command(hook.path), "timeout": TIMEOUT}]),
    );
    Value::Object(group)
}

fn canonical_hook_input(hook: &Hook) -> CstInputValue {
    let command = hook_command(hook.path);
    match hook.matcher {
        Some(matcher) => json!({
            matcher: matcher,
            hooks: [{"type": "command", command: command, timeout: TIMEOUT}],
        }),
        None => json!({
            hooks: [{"type": "command", command: command, timeout: TIMEOUT}],
        }),
    }
}

fn append_hooks_property_compact(
    content: &str,
    hook: &Hook,
    settings_path: &Path,
) -> io::Result<String> {
    let root = parse_ast_root_object(content, settings_path)?;
    let value = format!("{{\"SessionStart\":[{}]}}", canonical_hook_json(hook)?);
    Ok(append_object_property(content, &root, "hooks", &value))
}

fn append_session_property_compact(
    content: &str,
    hook: &Hook,
    settings_path: &Path,
) -> io::Result<String> {
    let root = parse_ast_root_object(content, settings_path)?;
    let hooks = root.get_object("hooks").ok_or_else(|| {
        io::Error::other(format!(
            "hook settings hooks at {} must be a JSON object",
            settings_path.display()
        ))
    })?;
    let value = format!("[{}]", canonical_hook_json(hook)?);
    Ok(append_object_property(
        content,
        hooks,
        "SessionStart",
        &value,
    ))
}

fn append_session_entry_compact(
    content: &str,
    hook: &Hook,
    settings_path: &Path,
) -> io::Result<String> {
    let root = parse_ast_root_object(content, settings_path)?;
    let session_start = root
        .get_object("hooks")
        .and_then(|hooks| hooks.get_array("SessionStart"))
        .ok_or_else(|| io::Error::other("hook entries for SessionStart must be an array"))?;
    Ok(append_array_element(
        content,
        session_start,
        &canonical_hook_json(hook)?,
    ))
}

fn parse_ast_root_object<'a>(content: &'a str, settings_path: &Path) -> io::Result<AstObject<'a>> {
    let parsed = parse_to_ast(content, &CollectOptions::default(), &strict_parse_options())
        .map_err(|err| {
            io::Error::other(format!(
                "failed to parse {}: {err}",
                settings_path.display()
            ))
        })?;
    match parsed.value {
        Some(AstValue::Object(object)) => Ok(object),
        _ => Err(io::Error::other(format!(
            "hook settings at {} must be a JSON object",
            settings_path.display()
        ))),
    }
}

fn append_object_property(
    content: &str,
    object: &AstObject<'_>,
    name: &str,
    value: &str,
) -> String {
    let key = serde_json::to_string(name).expect("JSON object keys are serializable");
    let key_value_separator = object
        .properties
        .first()
        .map(|property| &content[property.name.range().end..property.value.range().start])
        .unwrap_or(":");
    let insertion = format!("{key}{key_value_separator}{value}");
    let delimiter = object_delimiter(content, object);
    append_to_container(
        content,
        object.range,
        !object.properties.is_empty(),
        delimiter,
        &insertion,
    )
}

fn append_array_element(content: &str, array: &AstArray<'_>, value: &str) -> String {
    let delimiter = array_delimiter(content, array);
    append_to_container(
        content,
        array.range,
        !array.elements.is_empty(),
        delimiter,
        value,
    )
}

fn object_delimiter<'a>(content: &'a str, object: &AstObject<'_>) -> &'a str {
    match object.properties.as_slice() {
        [first, second, ..] => delimiter_suffix(&content[first.range.end..second.range.start]),
        [first] => &content[object.range.start + 1..first.range.start],
        [] => "",
    }
}

fn array_delimiter<'a>(content: &'a str, array: &AstArray<'_>) -> &'a str {
    match array.elements.as_slice() {
        [first, second, ..] => delimiter_suffix(&content[first.range().end..second.range().start]),
        [first] => &content[array.range.start + 1..first.range().start],
        [] => "",
    }
}

fn delimiter_suffix(delimiter: &str) -> &str {
    delimiter
        .split_once(',')
        .map(|(_, suffix)| suffix)
        .unwrap_or(delimiter)
}

fn append_to_container(
    content: &str,
    range: jsonc_parser::common::Range,
    has_elements: bool,
    delimiter: &str,
    value: &str,
) -> String {
    let closing = range.end - 1;
    let insertion_index = if has_elements {
        content[..closing].trim_end_matches([' ', '\t']).len()
    } else {
        closing
    };
    let mut updated = String::with_capacity(content.len() + delimiter.len() + value.len() + 1);
    updated.push_str(&content[..insertion_index]);
    if has_elements {
        updated.push(',');
        updated.push_str(delimiter);
    }
    updated.push_str(value);
    updated.push_str(&content[insertion_index..]);
    updated
}

fn canonical_hook_json(hook: &Hook) -> io::Result<String> {
    let command = serde_json::to_string(&hook_command(hook.path))?;
    let matcher = match hook.matcher {
        Some(m) => format!("\"matcher\":{},", serde_json::to_string(m)?),
        None => String::new(),
    };
    Ok(format!(
        "{{{matcher}\"hooks\":[{{\"type\":\"command\",\"command\":{command},\"timeout\":10}}]}}"
    ))
}

fn verify_updated(updated: String, settings_path: &Path, desired: &Value) -> io::Result<String> {
    let actual = parse_value(&updated, settings_path)?;
    if &actual != desired {
        return Err(io::Error::other(format!(
            "failed to safely update hook settings at {}",
            settings_path.display()
        )));
    }
    Ok(updated)
}

fn direct_children_are_compact(children: &[CstNode]) -> bool {
    !children.iter().any(CstNode::is_newline)
}

fn parse_value(content: &str, settings_path: &Path) -> io::Result<Value> {
    serde_json::from_str(content).map_err(|err| {
        io::Error::other(format!(
            "failed to parse {}: {err}",
            settings_path.display()
        ))
    })
}

fn reject_duplicate_keys(node: &CstNode, settings_path: &Path) -> io::Result<()> {
    if let Some(object) = node.as_object() {
        let mut names = HashSet::new();
        for property in object.properties() {
            let name = property
                .name()
                .ok_or_else(|| io::Error::other("JSON object property is missing a name"))?
                .decoded_value()
                .map_err(|err| io::Error::other(format!("failed to decode JSON key: {err}")))?;
            if !names.insert(name.clone()) {
                return Err(io::Error::other(format!(
                    "hook settings at {} contains duplicate key {name:?}",
                    settings_path.display()
                )));
            }
            if let Some(value) = property.value() {
                reject_duplicate_keys(&value, settings_path)?;
            }
        }
    } else if let Some(array) = node.as_array() {
        for element in array.elements() {
            reject_duplicate_keys(&element, settings_path)?;
        }
    }
    Ok(())
}

fn strict_parse_options() -> ParseOptions {
    ParseOptions {
        allow_comments: false,
        allow_loose_object_property_names: false,
        allow_trailing_commas: false,
        allow_missing_commas: false,
        allow_single_quoted_strings: false,
        allow_hexadecimal_numbers: false,
        allow_unary_plus_numbers: false,
    }
}
