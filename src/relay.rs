//! `herdr-app do|ls|status` from a terminal on a machine with no Herdr window
//! of its own (a server, a Mac whose app is closed) reaches the window that
//! shows that machine, through the machine's core: the request goes into the
//! `herdr-app.relay` document there, a window viewing the machine (it hears
//! the document change) takes it, runs it as that machine's own window would,
//! and writes the answer to `herdr-app.re.<id>`.
//!
//! Addresses stay the machine's own on both ends: the program asks for `t5`,
//! the window runs it on `vps/t5` and answers `t5`.

use crate::hc::Core;
use serde_json::{Value, json};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const DOC: &str = "herdr-app.relay";
/// Windows showing the machine, by window: when each last said so (ms).
const VIEWERS: &str = "herdr-app.viewers";
/// A window says it shows a machine this often; past three of these, it's gone.
pub const HEARTBEAT: Duration = Duration::from_secs(10);
/// A request nobody took in this long is dropped by the next writer.
const STALE_MS: u64 = 60_000;

fn reply_doc(id: &str) -> String {
    format!("herdr-app.re.{id}")
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn on(machine: Option<&str>) -> Value {
    machine.map_or(Value::Null, |m| json!(m))
}

fn get(core: &Core, name: &str, machine: Option<&str>) -> Result<(Value, u64), String> {
    let r = core.call("doc.get", json!({ "name": name, "on": on(machine) })).map_err(|e| e.to_string())?;
    Ok((r["value"].clone(), r["version"].as_u64().unwrap_or(0)))
}

fn set(core: &Core, name: &str, machine: Option<&str>, value: Value, version: u64) -> Result<bool, String> {
    match core.call("doc.set", json!({ "name": name, "on": on(machine), "value": value, "version": version })) {
        Ok(_) => Ok(true),
        Err(e) if crate::hc::error_kind(&e) == Some("conflict") => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

/// Read-modify-write with retries on conflict.
fn update(core: &Core, name: &str, machine: Option<&str>, f: impl Fn(Value) -> Value) -> Result<(), String> {
    for _ in 0..20 {
        let (value, version) = get(core, name, machine)?;
        if set(core, name, machine, f(value), version)? {
            return Ok(());
        }
    }
    Err(format!("{name}: too many writers"))
}

// ---- the program's side --------------------------------------------------

/// Sends `cmd` to the window showing this machine and waits for its answer.
pub fn request(cmd: &Value, timeout: Duration) -> Result<Value, String> {
    let core = Core::connect().map_err(|e| format!("no Herdr window here, and no core to reach one through: {e}"))?;
    let (viewers, _) = get(&core, VIEWERS, None)?;
    let now = now_ms();
    let alive = viewers.as_object().is_some_and(|v| v.values().any(|t| t.as_u64().is_some_and(|t| now.saturating_sub(t) < 3 * HEARTBEAT.as_millis() as u64)));
    if !alive {
        return Err("no Herdr window here, and none showing this machine".into());
    }
    let id = format!("{:08x}", rand_u32());
    let entry = json!({ "id": id, "cmd": cmd, "from": std::env::var("HC_TERMINAL_ID").unwrap_or_default(), "at": now });
    update(&core, DOC, None, |v| {
        let mut list: Vec<Value> = v["requests"].as_array().cloned().unwrap_or_default();
        list.retain(|r| now.saturating_sub(r["at"].as_u64().unwrap_or(0)) < STALE_MS);
        list.push(entry.clone());
        json!({ "requests": list })
    })?;
    let deadline = Instant::now() + timeout;
    let name = reply_doc(&id);
    while Instant::now() < deadline {
        let (value, version) = get(&core, &name, None)?;
        if !value.is_null() {
            let _ = set(&core, &name, None, Value::Null, version);
            return Ok(value["reply"].clone());
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    // Nobody took it: take it back, so a window coming later doesn't run it.
    let _ = update(&core, DOC, None, |v| {
        let list: Vec<Value> = v["requests"].as_array().cloned().unwrap_or_default().into_iter().filter(|r| r["id"] != id.as_str()).collect();
        json!({ "requests": list })
    });
    Err("the window showing this machine did not answer".into())
}

fn rand_u32() -> u32 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
    h.write_u32(std::process::id());
    h.finish() as u32
}

// ---- the window's side ---------------------------------------------------

/// Says this window shows `machine`, so programs there wait for it.
pub fn heartbeat(core: &Core, machine: &str, window: &str) -> Result<(), String> {
    let now = now_ms();
    update(core, VIEWERS, Some(machine), |v| {
        let mut map = v.as_object().cloned().unwrap_or_default();
        map.retain(|_, t| t.as_u64().is_some_and(|t| now.saturating_sub(t) < 6 * HEARTBEAT.as_millis() as u64));
        map.insert(window.to_owned(), json!(now));
        Value::Object(map)
    })
}

/// No longer showing it (quitting).
pub fn leave(core: &Core, machine: &str, window: &str) {
    let _ = update(core, VIEWERS, Some(machine), |v| {
        let mut map = v.as_object().cloned().unwrap_or_default();
        map.remove(window);
        Value::Object(map)
    });
}

/// Takes every waiting request on `machine`: once taken, no other window runs it.
pub fn claim(core: &Core, machine: &str) -> Result<Vec<Value>, String> {
    for _ in 0..20 {
        let (value, version) = get(core, DOC, Some(machine))?;
        let list = value["requests"].as_array().cloned().unwrap_or_default();
        if list.is_empty() {
            return Ok(vec![]);
        }
        if set(core, DOC, Some(machine), json!({ "requests": [] }), version)? {
            let now = now_ms();
            return Ok(list.into_iter().filter(|r| now.saturating_sub(r["at"].as_u64().unwrap_or(0)) < STALE_MS).collect());
        }
    }
    Err("relay: too many writers".into())
}

pub fn answer(core: &Core, machine: &str, id: &str, reply: Value) -> Result<(), String> {
    let name = reply_doc(id);
    let (_, version) = get(core, &name, Some(machine))?;
    set(core, &name, Some(machine), json!({ "reply": reply }), version).map(|_| ())
}

/// Whether a doc event line (from a subscription) is a relay request, and on which machine.
pub fn event_machine(line: &Value) -> Option<String> {
    let p = &line["params"];
    (line["method"] == "event" && p["type"] == "doc" && p["data"]["name"] == DOC).then(|| p["machine"].as_str().map(str::to_owned)).flatten()
}

// ---- addresses -----------------------------------------------------------

/// Values that are text, not addresses: never qualified.
const TEXT: &[&str] = &["text", "keys", "argv", "env", "labels", "folder", "name", "task", "props", "message", "title", "url", "path", "direction", "mode", "place", "mod"];

/// A request as the window runs it: the machine's own ids (`t5`, `p1a2`) become
/// the window's (`vps/t5`), where the window knows them (`known`).
pub fn qualify(cmd: &Value, machine: &str, known: &dyn Fn(&str) -> bool, caller_space: Option<&str>) -> Value {
    let q = |s: &str| {
        let full = format!("{machine}/{s}");
        if !s.contains('/') && known(&full) { full } else { s.to_owned() }
    };
    let mut cmd = cmd.clone();
    if let Some(name) = cmd["do"].as_str() {
        // `mod.command:t5:t4`: a mod command's arguments, in its name
        let name: Vec<String> = name.split(':').enumerate().map(|(i, part)| if i == 0 { part.to_owned() } else { q(part) }).collect();
        cmd["do"] = json!(name.join(":"));
        let mut args = cmd["args"].take();
        walk(&mut args, &|s: &str| q(s));
        if args.is_null() {
            args = json!({});
        }
        if let Some(a) = args.as_object_mut() {
            // a space made there is that machine's, as on its own window
            if cmd["do"] == "space.new" && !a.contains_key("machine") {
                a.insert("machine".into(), json!(machine));
            }
            if cmd["do"] == "tab.new" && !a.contains_key("space") && let Some(space) = caller_space {
                a.insert("space".into(), json!(space));
            }
            if a.is_empty() {
                args = Value::Null;
            }
        }
        cmd["args"] = args;
    }
    cmd
}

/// Qualifies the ids in a request's arguments, leaving text alone (`TEXT`).
fn walk(v: &mut Value, q: &dyn Fn(&str) -> String) {
    match v {
        Value::String(s) => *s = q(s),
        Value::Array(a) => a.iter_mut().for_each(|v| walk(v, q)),
        Value::Object(o) => {
            for (k, v) in o.iter_mut() {
                if !TEXT.contains(&k.as_str()) {
                    walk(v, q);
                }
            }
        }
        _ => {}
    }
}

/// An answer as the machine's own window would give it: only that machine's
/// spaces, by its own ids.
pub fn localize(reply: &Value, machine: &str) -> Value {
    let mut reply = reply.clone();
    if let Some(spaces) = reply.get_mut("spaces").and_then(Value::as_array_mut) {
        spaces.retain(|s| s["machine"] == machine);
        for s in spaces.iter_mut() {
            s["machine"] = Value::Null;
        }
    }
    strip(&mut reply, &format!("{machine}/"));
    reply
}

fn strip(v: &mut Value, prefix: &str) {
    match v {
        Value::String(s) => {
            if let Some(rest) = s.strip_prefix(prefix) {
                *s = rest.to_owned();
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|v| strip(v, prefix)),
        Value::Object(o) => o.values_mut().for_each(|v| strip(v, prefix)),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_name_the_machines_own_ids() {
        let known = |s: &str| ["vps/t5", "vps/t4", "vps/p9", "vps/sp1"].contains(&s);
        let cmd = json!({"do": "pane.split", "args": {"pane": "p9", "direction": "down", "argv": ["t5"], "labels": {"sidekick.host": "t4"}}});
        assert_eq!(
            qualify(&cmd, "vps", &known, None),
            json!({"do": "pane.split", "args": {"pane": "vps/p9", "direction": "down", "argv": ["t5"], "labels": {"sidekick.host": "t4"}}})
        );
        // text stays text, an unknown id stays as it is
        let send = json!({"do": "terminal.send_text", "args": {"terminal": "t5", "text": "t5"}});
        assert_eq!(qualify(&send, "vps", &known, None)["args"], json!({"terminal": "vps/t5", "text": "t5"}));
        assert_eq!(qualify(&json!({"do": "pane.focus", "args": {"pane": "p77"}}), "vps", &known, None)["args"], json!({"pane": "p77"}));
        // a mod command's own arguments, in its name
        assert_eq!(qualify(&json!({"do": "nvim-aware.editor_enter:t5:t4"}), "vps", &known, None)["do"], "nvim-aware.editor_enter:vps/t5:vps/t4");
        // made there: on that machine, in the caller's space
        assert_eq!(qualify(&json!({"do": "space.new"}), "vps", &known, None)["args"], json!({"machine": "vps"}));
        assert_eq!(qualify(&json!({"do": "tab.new", "args": {}}), "vps", &known, Some("vps/sp1"))["args"], json!({"space": "vps/sp1"}));
        assert_eq!(qualify(&json!({"do": "pane.zoom"}), "vps", &known, None)["args"], Value::Null);
    }

    #[test]
    fn answers_are_the_machines_own_window_s() {
        let world = json!({"spaces": [
            {"id": "sp0", "machine": null, "tabs": [{"terminals": [{"terminal": "t1"}]}]},
            {"id": "vps/sp1", "machine": "vps", "tabs": [{"id": "vps/tb1", "terminals": [{"terminal": "vps/t5", "pane": "vps/p9"}]}]},
            {"id": "box/sp2", "machine": "box", "tabs": []},
        ]});
        assert_eq!(
            localize(&world, "vps"),
            json!({"spaces": [{"id": "sp1", "machine": null, "tabs": [{"id": "tb1", "terminals": [{"terminal": "t5", "pane": "p9"}]}]}]})
        );
        assert_eq!(localize(&json!({"pane": "vps/p3", "terminal": "vps/t7"}), "vps"), json!({"pane": "p3", "terminal": "t7"}));
    }

    #[test]
    fn relay_events_name_their_machine() {
        let ev = json!({"method": "event", "params": {"type": "doc", "machine": "vps", "data": {"name": DOC, "version": 3}}});
        assert_eq!(event_machine(&ev), Some("vps".into()));
        let other = json!({"method": "event", "params": {"type": "doc", "machine": "vps", "data": {"name": "herdr-app", "version": 3}}});
        assert_eq!(event_machine(&other), None);
    }
}
