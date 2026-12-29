//! Mode « Gemini (Antigravity) » : l'assistant passe par la CLI Antigravity de
//! Google (`agy`), installée sur le PC et connectée au compte Google de
//! l'utilisateur. Pratique pour qui n'a pas d'abonnement Claude. L'application
//! ne voit jamais les identifiants : la connexion se fait avec `agy login`.
//!
//! Chaque message lance `agy --print=<message>` en stream-json, depuis un
//! dossier de travail propre à l'app qui contient :
//! - `AGENTS.md` : notre prompt système (règle toujours active) ;
//! - `.agents/mcp_config.json` : le serveur MCP de l'app (`solo-crm
//!   --mcp-server`, voir mcp.rs) avec les outils en lecture seule de tools.rs.
//!
//! Les permissions de la session (`--settings`) autorisent ces outils et
//! refusent les commandes, la lecture/écriture de fichiers et le web.
//! `--conversation <id>` reprend la conversation au message suivant.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

use super::cli::{no_window, search_dirs};
#[cfg(windows)]
use super::cli::new_console;
#[cfg(not(windows))]
use super::cli::run_install_script;
use super::{tools, CANCEL, EVENT};
use crate::db::*;
use crate::mail::env;

/// Chemin de agy imposé dans les paramètres (facultatif).
pub const AGY_PATH_KEY: &str = "AGY_CLI_PATH";
/// Modèle Antigravity (voir `agy models`) ; vide = celui par défaut.
pub const AGY_MODEL_KEY: &str = "ASSISTANT_AGY_MODEL";
const SERVER: &str = "solocrm";
#[cfg(not(windows))]
const INSTALL_SH: &str = "curl -fsSL https://antigravity.google/cli/install.sh | bash";
#[cfg(windows)]
const INSTALL_PS1: &str = "irm https://antigravity.google/cli/install.ps1 | iex";

static CHILD: Mutex<Option<Child>> = Mutex::new(None);

fn exe_name() -> &'static str {
    if cfg!(windows) {
        "agy.exe"
    } else {
        "agy"
    }
}

/// Emplacements de agy : réglage, installeur officiel, PATH.
pub fn find_agy() -> Option<PathBuf> {
    if let Some(p) = env(AGY_PATH_KEY).map(PathBuf::from).filter(|p| p.is_file()) {
        return Some(p);
    }
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        candidates.push(local.join("agy").join("bin").join(exe_name()));
    }
    if let Some(h) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from) {
        candidates.push(h.join(".local").join("bin").join(exe_name()));
    }
    candidates.extend(search_dirs().into_iter().map(|d| d.join(exe_name())));
    candidates.into_iter().find(|p| p.is_file())
}

fn run_quick(exe: &Path, args: &[&str]) -> Option<(bool, String)> {
    let out = no_window(&mut Command::new(exe)).args(args).stdin(Stdio::null()).output().ok()?;
    Some((out.status.success(), String::from_utf8_lossy(&out.stdout).trim().to_string()))
}

fn logged_in(exe: &Path) -> bool {
    run_quick(exe, &["login", "--status"]).map(|(ok, _)| ok).unwrap_or(false)
}

/// Installée ? Version ? Connectée ?
pub fn agy_status() -> Value {
    let Some(exe) = find_agy() else {
        return json!({ "installed": false, "loggedIn": false });
    };
    let version = run_quick(&exe, &["--version"]).map(|(_, v)| v).unwrap_or_default();
    json!({
        "installed": true,
        "path": exe.to_string_lossy(),
        "version": version,
        "loggedIn": logged_in(&exe),
    })
}

#[tauri::command(async)]
pub fn assistant_agy_status() -> Value {
    agy_status()
}

/// Lance l'installeur officiel d'Antigravity (fenêtre PowerShell visible sous Windows).
#[tauri::command(async)]
pub fn assistant_agy_install() -> R<()> {
    #[cfg(windows)]
    {
        let script = format!(
            "{INSTALL_PS1}; if ($?) {{ Write-Host ''; Write-Host 'Antigravity est installé. Retourne dans Solo CRM pour te connecter.' }}; Read-Host 'Appuie sur Entrée pour fermer'"
        );
        new_console(&mut Command::new("powershell.exe"))
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
            .spawn()
            .map_err(|e| format!("Impossible de lancer PowerShell : {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        run_install_script(INSTALL_SH)
    }
}

/// Ouvre la connexion officielle (`agy login`, dans le navigateur).
#[tauri::command(async)]
pub fn assistant_agy_login() -> R<()> {
    let exe = find_agy().ok_or("Antigravity n'est pas installé.")?;
    #[cfg(windows)]
    {
        let path = exe.to_string_lossy().replace('\'', "''");
        let script = format!(
            "& '{path}' login; if ($LASTEXITCODE -eq 0) {{ Write-Host 'Connecté. Tu peux fermer cette fenêtre.' }}; Read-Host 'Appuie sur Entrée pour fermer'"
        );
        new_console(&mut Command::new("powershell.exe"))
            .args(["-NoProfile", "-Command", &script])
            .spawn()
            .map_err(|e| format!("Impossible de lancer la connexion : {e}"))?;
    }
    #[cfg(not(windows))]
    {
        no_window(&mut Command::new(exe)).arg("login").spawn().map_err(|e| format!("Impossible de lancer la connexion : {e}"))?;
    }
    Ok(())
}

// ── Conversation ────────────────────────────────────────────────────────────

fn tool_names() -> Vec<String> {
    tools::definitions()
        .as_array()
        .map(|a| a.iter().filter_map(|t| t["name"].as_str().map(String::from)).collect())
        .unwrap_or_default()
}

/// Permissions de la session : seuls les outils du CRM, rien d'autre.
fn session_settings() -> String {
    json!({
        "permissions": {
            "allow": [format!("mcp({SERVER}/*)")],
            "deny": ["command(*)", "unsandboxed(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)"],
        },
    })
    .to_string()
}

/// Dossier de travail : AGENTS.md (prompt système) et configuration MCP.
fn prepare(state: &AppState) -> R<PathBuf> {
    let work = state.dir.join("assistant").join("antigravity");
    let agents = work.join(".agents");
    std::fs::create_dir_all(&agents).s()?;
    let prompt = format!(
        "{}\n\nOutils : tu n'utilises que les outils du serveur MCP « {SERVER} ». Tu n'exécutes aucune \
commande, ne lis ni n'écris aucun fichier et ne vas pas sur le web.\n",
        super::system_prompt(state)
    );
    std::fs::write(work.join("AGENTS.md"), prompt).s()?;
    let names = tool_names();
    let eager: serde_json::Map<String, Value> = names.iter().map(|n| (n.clone(), json!({ "eager": true }))).collect();
    let exe = std::env::current_exe().s()?;
    let config = json!({
        "mcpServers": {
            SERVER: {
                "command": exe.to_string_lossy(),
                "args": [super::mcp::FLAG, state.dir.to_string_lossy()],
                "enabledTools": names,
                "tools": eager,
            }
        }
    });
    std::fs::write(agents.join("mcp_config.json"), serde_json::to_string_pretty(&config).unwrap()).s()?;
    Ok(work)
}

/// Nom et arguments d'un appel d'outil du CRM (direct ou via `call_mcp_tool`).
fn crm_call(step: &Value) -> Option<(String, Value)> {
    let info = &step["tool_info"];
    let name = step["tool_name"].as_str().or_else(|| info["name"].as_str()).unwrap_or("");
    let params = &info["parameters"];
    if name == "call_mcp_tool" {
        let server = params["ServerName"].as_str().unwrap_or("");
        if server != SERVER {
            return None;
        }
        let tool = params["ToolName"].as_str()?.to_string();
        let args = match &params["Arguments"] {
            Value::String(s) => serde_json::from_str(s).unwrap_or(Value::Null),
            v => v.clone(),
        };
        return Some((tool, args));
    }
    let prefix = format!("mcp_{SERVER}_");
    name.strip_prefix(&prefix).map(|t| (t.to_string(), params.clone()))
}

fn friendly_error(text: &str) -> String {
    let low = text.to_lowercase();
    if low.contains("not signed in") || low.contains("authenticat") || low.contains("sign in") || low.contains("login") {
        "Antigravity n'est pas connecté à ton compte Google : Paramètres > Assistant > Se connecter.".into()
    } else if low.contains("quota") || low.contains("resource_exhausted") || low.contains("rate limit") || low.contains("limit reached") {
        format!("Limite d'utilisation de ton compte Gemini atteinte : {text}")
    } else {
        format!("Antigravity : {}", text.chars().take(400).collect::<String>())
    }
}

/// Un message de l'utilisateur en mode Antigravity. Renvoie l'identifiant de
/// conversation à repasser au message suivant.
#[tauri::command(async)]
pub fn assistant_chat_agy(
    handle: AppHandle,
    state: State<'_, AppState>,
    turn: String,
    prompt: String,
    session_id: Option<String>,
) -> R<Value> {
    CANCEL.store(false, Ordering::Relaxed);
    let exe = find_agy().ok_or("Antigravity n'est pas installé : Paramètres > Assistant > Installer Antigravity.")?;
    // Sans connexion, agy attendrait une connexion dans le terminal : on vérifie avant.
    if !logged_in(&exe) {
        return Err(friendly_error("not signed in"));
    }
    let work = prepare(&state)?;
    let emit = |payload: Value| {
        let mut p = payload;
        p["turn"] = Value::String(turn.clone());
        let _ = handle.emit(EVENT, p);
    };

    let mut cmd = Command::new(&exe);
    // Le message est collé au drapeau (--print=…) : agy l'exige, et un message
    // qui commence par « - » ne peut pas être pris pour une option.
    cmd.current_dir(&work)
        .arg(format!("--print={prompt}"))
        .args(["--output-format", "stream-json", "--disable-slash-commands"])
        .arg("--settings")
        .arg(session_settings())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(model) = env(AGY_MODEL_KEY) {
        cmd.args(["--model", &model]);
    }
    if let Some(id) = session_id.as_deref().filter(|s| !s.is_empty()) {
        cmd.args(["--conversation", id]);
    }
    let mut child = no_window(&mut cmd).spawn().map_err(|e| format!("Impossible de lancer Antigravity : {e}"))?;
    let stdout = child.stdout.take().ok_or("Sortie d'Antigravity indisponible")?;
    let stderr = child.stderr.take();
    let err_reader = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(mut e) = stderr {
            let _ = e.read_to_string(&mut s);
        }
        s
    });
    *CHILD.lock().unwrap_or_else(|p| p.into_inner()) = Some(child);
    if CANCEL.load(Ordering::Relaxed) {
        cancel();
    }

    let mut conversation = session_id.clone();
    let mut text_steps: HashSet<i64> = HashSet::new();
    let mut tool_steps: HashMap<i64, (String, Value)> = HashMap::new();
    let mut streamed = false;
    let mut result: Option<Value> = None;

    for line in BufReader::new(stdout).lines() {
        let Ok(line) = line else { break };
        let Ok(ev) = serde_json::from_str::<Value>(&line) else { continue };
        let kind = ev["event"].as_str().unwrap_or("");
        if let Some(id) = ev["conversation_id"].as_str().filter(|s| !s.is_empty()) {
            conversation = Some(id.to_string());
        }
        match kind {
            "step_update" => {
                let step = &ev["step_update"];
                let index = step["step_index"].as_i64().unwrap_or(-1);
                let finished = matches!(step["state"].as_str(), Some("DONE") | Some("ERROR"));
                match step["step_type"].as_str().unwrap_or("") {
                    "agent_response" => {
                        if let Some(delta) = step["text_delta"].as_str().filter(|d| !d.is_empty()) {
                            if text_steps.insert(index) {
                                emit(json!({ "kind": "text_start" }));
                            }
                            emit(json!({ "kind": "text", "text": delta }));
                            streamed = true;
                        }
                    }
                    "tool" => {
                        let id = format!("agy-{index}");
                        if let std::collections::hash_map::Entry::Vacant(e) = tool_steps.entry(index) {
                            let Some((name, args)) = crm_call(step) else { continue };
                            emit(json!({ "kind": "tool", "id": id, "name": name }));
                            e.insert((name, args));
                        } else if let Some((_, args)) = tool_steps.get_mut(&index) {
                            // Les arguments peuvent n'être complets qu'à la fin de l'étape.
                            if let Some((_, a)) = crm_call(step) {
                                if !a.is_null() {
                                    *args = a;
                                }
                            }
                        }
                        if finished {
                            let (name, args) = tool_steps.get(&index).cloned().unwrap_or_default();
                            let error = step["state"] == "ERROR" || !step["tool_info"]["error"].is_null();
                            if tools::WIDGET_TOOLS.contains(&name.as_str()) && !error {
                                if let Ok(out) = tools::run(&state, &name, &args) {
                                    if let Some(w) = out.widget {
                                        emit(json!({ "kind": "widget", "id": id, "widget": w }));
                                    }
                                }
                            }
                            let mut done = json!({ "kind": "tool_done", "id": id });
                            if error {
                                done["error"] = json!("erreur");
                            }
                            emit(done);
                        }
                    }
                    _ => {}
                }
            }
            "result" => {
                let r = &ev["result"];
                if let Some(id) = r["conversation_id"].as_str().filter(|s| !s.is_empty()) {
                    conversation = Some(id.to_string());
                }
                result = Some(r.clone());
            }
            _ => {}
        }
    }

    let child = CHILD.lock().unwrap_or_else(|p| p.into_inner()).take();
    let status = child.and_then(|mut c| c.wait().ok());
    let stderr_text = err_reader.join().unwrap_or_default();

    if CANCEL.load(Ordering::Relaxed) {
        return Ok(json!({ "sessionId": conversation, "stopReason": "cancelled" }));
    }
    match result {
        Some(r) if r["status"].as_str() != Some("ERROR") => {
            // Rien n'a été diffusé au fil de l'eau : on affiche la réponse finale.
            if !streamed {
                if let Some(text) = r["response"].as_str().filter(|t| !t.trim().is_empty()) {
                    emit(json!({ "kind": "text_start" }));
                    emit(json!({ "kind": "text", "text": text }));
                }
            }
            Ok(json!({ "sessionId": conversation, "stopReason": "end_turn" }))
        }
        Some(r) => Err(friendly_error(r["error"].as_str().unwrap_or("erreur inconnue"))),
        None => {
            let detail = stderr_text.lines().rfind(|l| !l.trim().is_empty()).unwrap_or("").to_string();
            let code = status.and_then(|s| s.code()).map(|c| format!(" (code {c})")).unwrap_or_default();
            Err(if detail.is_empty() { format!("Antigravity s'est arrêté sans répondre{code}.") } else { friendly_error(&detail) })
        }
    }
}

/// Interrompt la réponse en cours (arrêt du processus agy).
pub fn cancel() {
    if let Some(child) = CHILD.lock().unwrap_or_else(|p| p.into_inner()).as_mut() {
        let _ = child.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_crm_tool_calls() {
        let lazy = json!({ "tool_name": "call_mcp_tool", "tool_info": { "name": "call_mcp_tool", "parameters": {
            "ServerName": "solocrm", "ToolName": "get_invoice", "Arguments": "{\"id\":\"inv1\"}" } } });
        assert_eq!(crm_call(&lazy), Some(("get_invoice".into(), json!({ "id": "inv1" }))));
        let eager = json!({ "tool_name": "mcp_solocrm_show_widget", "tool_info": { "parameters": { "type": "stats" } } });
        assert_eq!(crm_call(&eager), Some(("show_widget".into(), json!({ "type": "stats" }))));
        let other = json!({ "tool_name": "run_command", "tool_info": { "parameters": {} } });
        assert_eq!(crm_call(&other), None);
        let other_server = json!({ "tool_name": "call_mcp_tool", "tool_info": { "parameters": { "ServerName": "x", "ToolName": "y" } } });
        assert_eq!(crm_call(&other_server), None);
    }

    #[test]
    fn settings_allow_only_crm_tools() {
        let s: Value = serde_json::from_str(&session_settings()).unwrap();
        assert_eq!(s["permissions"]["allow"], json!(["mcp(solocrm/*)"]));
        assert!(s["permissions"]["deny"].as_array().unwrap().contains(&json!("command(*)")));
    }

    #[test]
    fn auth_errors_are_explained() {
        assert!(friendly_error("authentication failed or timed out").contains("Se connecter"));
    }
}
