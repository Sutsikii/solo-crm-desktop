//! Mode « abonnement Claude » : l'assistant passe par Claude Code installé sur
//! le PC et connecté au compte claude.ai de l'utilisateur (Pro, Max…), donc
//! sans facturation API. L'application ne voit jamais les identifiants : la
//! connexion se fait avec `claude auth login`, le parcours officiel d'Anthropic.
//!
//! Chaque message lance `claude -p` en streaming (stream-json) avec :
//! - aucun outil intégré (`--tools ""`), seulement le serveur MCP de l'app
//!   (`solo-crm --mcp-server`, voir mcp.rs) qui expose les outils en
//!   lecture seule de tools.rs ;
//! - notre prompt système, et `--resume <session>` pour suivre la conversation.
//!
//! Les événements sont relayés à l'interface comme en mode API.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

use super::{tools, CANCEL, EVENT};
use crate::db::*;
use crate::mail::env;

/// Chemin de Claude Code imposé dans les paramètres (facultatif).
pub const CLI_PATH_KEY: &str = "CLAUDE_CLI_PATH";
/// Modèle en mode abonnement : opus, sonnet, haiku ou vide (celui de Claude Code).
pub const CLI_MODEL_KEY: &str = "ASSISTANT_CLI_MODEL";
const SERVER: &str = "solocrm";
#[cfg(not(windows))]
const INSTALL_SH: &str = "curl -fsSL https://claude.ai/install.sh | bash";
#[cfg(windows)]
const INSTALL_PS1: &str = "irm https://claude.ai/install.ps1 | iex";

static CHILD: Mutex<Option<Child>> = Mutex::new(None);

#[cfg(windows)]
pub(super) fn no_window(cmd: &mut Command) -> &mut Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW)
}
/// Lancée depuis le Dock ou un menu, l'app n'hérite pas du PATH du terminal : on le
/// complète, sinon une CLI installée par npm ou Homebrew ne trouve pas `node`.
#[cfg(not(windows))]
pub(super) fn no_window(cmd: &mut Command) -> &mut Command {
    if let Ok(path) = std::env::join_paths(search_dirs()) {
        cmd.env("PATH", path);
    }
    cmd
}

/// Dossiers du PATH, plus ceux où s'installent les CLI sous macOS et Linux.
pub(super) fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    if cfg!(not(windows)) {
        let home = std::env::var_os("HOME").map(PathBuf::from);
        let extra = home
            .iter()
            .flat_map(|h| [h.join(".local/bin"), h.join(".npm-global/bin")])
            .chain(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].map(PathBuf::from));
        for dir in extra {
            if !dirs.contains(&dir) {
                dirs.push(dir);
            }
        }
    }
    dirs
}

/// Lance un script d'installation officiel sans terminal et attend sa fin.
#[cfg(not(windows))]
pub(super) fn run_install_script(script: &str) -> R<()> {
    // pipefail : un échec de curl compte, au lieu d'un script vide « réussi ».
    let out = no_window(&mut Command::new("bash"))
        .args(["-c", &format!("set -o pipefail; {script}")])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Impossible de lancer l'installation : {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&out.stderr);
    let detail = stderr.lines().rev().map(str::trim).find(|l| !l.is_empty()).unwrap_or("raison inconnue");
    Err(format!("L'installation a échoué : {}", detail.chars().take(300).collect::<String>()))
}

/// Ouvre une fenêtre de console visible (installation, connexion).
#[cfg(windows)]
pub(super) fn new_console(cmd: &mut Command) -> &mut Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
    cmd.creation_flags(CREATE_NEW_CONSOLE)
}

fn exe_name() -> &'static str {
    if cfg!(windows) {
        "claude.exe"
    } else {
        "claude"
    }
}

/// Emplacements de Claude Code : réglage, installeur officiel, WinGet, npm, PATH.
pub fn find_claude() -> Option<PathBuf> {
    if let Some(p) = env(CLI_PATH_KEY).map(PathBuf::from).filter(|p| p.is_file()) {
        return Some(p);
    }
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(h) = &home {
        candidates.push(h.join(".local").join("bin").join(exe_name()));
        candidates.push(h.join(".claude").join("local").join(exe_name()));
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        candidates.push(local.join("Microsoft").join("WinGet").join("Links").join(exe_name()));
    }
    if let Some(roaming) = std::env::var_os("APPDATA").map(PathBuf::from) {
        candidates.push(roaming.join("npm").join("node_modules").join("@anthropic-ai").join("claude-code").join("bin").join(exe_name()));
    }
    candidates.extend(search_dirs().into_iter().map(|d| d.join(exe_name())));
    candidates.into_iter().find(|p| p.is_file())
}

fn run_quick(exe: &Path, args: &[&str]) -> Option<(bool, String)> {
    let out = no_window(&mut Command::new(exe)).args(args).stdin(Stdio::null()).output().ok()?;
    Some((out.status.success(), String::from_utf8_lossy(&out.stdout).trim().to_string()))
}

/// Installé ? Version ? Connecté (et avec quel type de compte) ?
pub fn cli_status() -> Value {
    let Some(exe) = find_claude() else {
        return json!({ "installed": false, "loggedIn": false });
    };
    let version = run_quick(&exe, &["--version"]).map(|(_, v)| v).unwrap_or_default();
    let (logged_in, auth) = match run_quick(&exe, &["auth", "status"]) {
        Some((ok, text)) => (ok, serde_json::from_str::<Value>(&text).unwrap_or(Value::Null)),
        None => (false, Value::Null),
    };
    let method = auth["authMethod"].as_str().unwrap_or("");
    let logged_in = auth["loggedIn"].as_bool().unwrap_or(logged_in);
    json!({
        "installed": true,
        "path": exe.to_string_lossy(),
        "version": version,
        "loggedIn": logged_in && method != "none",
        "authMethod": if method.is_empty() { Value::Null } else { json!(method) },
        "account": auth.get("email").or_else(|| auth.get("account")).cloned().unwrap_or(Value::Null),
        "subscription": auth.get("subscriptionType").cloned().unwrap_or(Value::Null),
    })
}

#[tauri::command(async)]
pub fn assistant_cli_status() -> Value {
    cli_status()
}

/// Lance l'installeur officiel de Claude Code (fenêtre PowerShell visible sous Windows).
#[tauri::command(async)]
pub fn assistant_cli_install() -> R<()> {
    #[cfg(windows)]
    {
        let script = format!(
            "{INSTALL_PS1}; if ($?) {{ Write-Host ''; Write-Host 'Claude Code est installé. Retourne dans Solo CRM pour te connecter.' }}; Read-Host 'Appuie sur Entrée pour fermer'"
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

// ── Connexion depuis l'application ─────────────────────────────────────────
//
// `claude auth login` tourne en arrière-plan, sans console. Il ouvre lui-même
// le navigateur sur la page de connexion d'Anthropic, qui revient sur un port
// local : rien à faire de plus. Il affiche aussi un lien de secours dont la
// page donne un code à coller : on relaie ce lien à l'interface, et le code
// saisi dans l'app est écrit sur son entrée standard. L'app ne voit jamais le
// mot de passe.

/// Événement envoyé à l'interface pendant la connexion.
pub const LOGIN_EVENT: &str = "assistant-cli-login";

static LOGIN: Mutex<Option<Child>> = Mutex::new(None);

/// Premier lien https affiché par Claude Code (page de connexion de secours).
fn login_url(text: &str) -> Option<String> {
    let start = text.find("https://")?;
    let url: String = text[start..].chars().take_while(|c| !c.is_whitespace()).collect();
    (url.len() > "https://".len()).then_some(url)
}

/// Dernière ligne utile de la sortie, pour expliquer un échec.
fn login_failure(text: &str) -> String {
    let detail = text
        .lines()
        .map(|l| l.rsplit("prompted >").next().unwrap_or(l).trim())
        .rfind(|l| !l.is_empty() && !l.contains("https://") && !l.starts_with("Opening browser") && !l.starts_with("If the browser"))
        .unwrap_or("");
    if detail.is_empty() {
        "La connexion n'a pas abouti. Réessaie.".into()
    } else {
        format!("La connexion n'a pas abouti : {}", detail.chars().take(300).collect::<String>())
    }
}

fn stop_login() {
    if let Some(mut child) = LOGIN.lock().unwrap_or_else(|p| p.into_inner()).take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// Lance la connexion officielle (`claude auth login`) sans terminal. Les
/// étapes arrivent par l'événement LOGIN_EVENT : `url` (lien de secours),
/// puis `done` avec `ok` et éventuellement `error`.
#[tauri::command(async)]
pub fn assistant_cli_login(handle: AppHandle) -> R<()> {
    let exe = find_claude().ok_or("Claude Code n'est pas installé.")?;
    stop_login();
    let mut child = no_window(&mut Command::new(&exe))
        .args(["auth", "login", "--claudeai"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Impossible de lancer la connexion : {e}"))?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    *LOGIN.lock().unwrap_or_else(|p| p.into_inner()) = Some(child);

    std::thread::spawn(move || {
        let err_reader = std::thread::spawn(move || {
            let mut text = String::new();
            if let Some(mut e) = stderr {
                let _ = e.read_to_string(&mut text);
            }
            text
        });
        // Lecture par morceaux : l'invite « Paste code here » ne finit pas par un retour à la ligne.
        let mut out = String::new();
        let mut sent_url = false;
        if let Some(mut o) = stdout {
            let mut buf = [0u8; 1024];
            while let Ok(n) = o.read(&mut buf) {
                if n == 0 {
                    break;
                }
                out.push_str(&String::from_utf8_lossy(&buf[..n]));
                if !sent_url {
                    if let Some(url) = login_url(&out) {
                        sent_url = true;
                        let _ = handle.emit(LOGIN_EVENT, json!({ "kind": "url", "url": url }));
                    }
                }
            }
        }
        let errors = err_reader.join().unwrap_or_default();
        let Some(mut child) = LOGIN.lock().unwrap_or_else(|p| p.into_inner()).take() else {
            // Annulée (ou remplacée par une nouvelle tentative).
            return;
        };
        let ok = child.wait().map(|s| s.success()).unwrap_or(false) && cli_status()["loggedIn"] == true;
        let mut payload = json!({ "kind": "done", "ok": ok });
        if !ok {
            payload["error"] = json!(login_failure(&format!("{out}\n{errors}")));
        }
        let _ = handle.emit(LOGIN_EVENT, payload);
    });
    Ok(())
}

/// Code de connexion collé dans l'app (page de connexion de secours).
#[tauri::command(async)]
pub fn assistant_cli_login_code(code: String) -> R<()> {
    let code = code.trim();
    if code.is_empty() {
        return Err("Colle le code affiché sur la page de connexion.".into());
    }
    let mut guard = LOGIN.lock().unwrap_or_else(|p| p.into_inner());
    let stdin = guard.as_mut().and_then(|c| c.stdin.as_mut()).ok_or("La connexion n'est plus en cours : relance-la.")?;
    stdin.write_all(format!("{code}\n").as_bytes()).and_then(|_| stdin.flush()).map_err(|e| format!("Impossible d'envoyer le code : {e}"))
}

/// Abandonne la connexion en cours.
#[tauri::command(async)]
pub fn assistant_cli_login_cancel() {
    stop_login();
}

// ── Conversation ────────────────────────────────────────────────────────────

fn strip_prefix(name: &str) -> &str {
    name.strip_prefix(&format!("mcp__{SERVER}__")).unwrap_or(name)
}

/// Repéré par l'interface pour proposer « Se reconnecter » sous l'erreur.
const NOT_LOGGED_IN: &str = "Claude Code n'est plus connecté à ton compte Claude.";

fn friendly_error(text: &str) -> String {
    let low = text.to_lowercase();
    if low.contains("login") || low.contains("logged in") || low.contains("authenticat") || low.contains("invalid api key") || low.contains("oauth") || low.contains("401") {
        NOT_LOGGED_IN.into()
    } else if low.contains("usage limit") || low.contains("rate limit") || low.contains("limit reached") {
        format!("Limite d'utilisation de ton abonnement atteinte : {text}")
    } else {
        format!("Claude Code : {}", text.chars().take(400).collect::<String>())
    }
}

/// Fichiers passés à Claude Code : prompt système et configuration MCP.
fn prepare(state: &AppState) -> R<(PathBuf, PathBuf, PathBuf)> {
    let work = state.dir.join("assistant");
    std::fs::create_dir_all(&work).s()?;
    let prompt = work.join("system-prompt.md");
    std::fs::write(&prompt, super::system_prompt(state)).s()?;
    let exe = std::env::current_exe().s()?;
    let config = json!({
        "mcpServers": {
            SERVER: {
                "type": "stdio",
                "command": exe.to_string_lossy(),
                "args": [super::mcp::FLAG, state.dir.to_string_lossy()],
            }
        }
    });
    let mcp = work.join("mcp.json");
    std::fs::write(&mcp, serde_json::to_string_pretty(&config).unwrap()).s()?;
    Ok((work, prompt, mcp))
}

/// Un message de l'utilisateur en mode abonnement. Renvoie l'identifiant de
/// session Claude Code à repasser au message suivant.
#[tauri::command(async)]
pub fn assistant_chat_cli(
    handle: AppHandle,
    state: State<'_, AppState>,
    turn: String,
    prompt: String,
    session_id: Option<String>,
) -> R<Value> {
    CANCEL.store(false, Ordering::Relaxed);
    let exe = find_claude().ok_or("Claude Code n'est pas installé : Paramètres > Assistant > Installer Claude Code.")?;
    let (work, system, mcp) = prepare(&state)?;
    let emit = |payload: Value| {
        let mut p = payload;
        p["turn"] = Value::String(turn.clone());
        let _ = handle.emit(EVENT, p);
    };

    let mut cmd = Command::new(&exe);
    cmd.current_dir(&work)
        .args(["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"])
        .args(["--tools", ""])
        .arg("--strict-mcp-config")
        .arg("--mcp-config")
        .arg(&mcp)
        .args(["--allowedTools", &format!("mcp__{SERVER}")])
        .args(["--permission-mode", "dontAsk"])
        .arg("--system-prompt-file")
        .arg(&system)
        .args(["--effort", "medium"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(model) = env(CLI_MODEL_KEY) {
        cmd.args(["--model", &model]);
    }
    if let Some(id) = session_id.as_deref().filter(|s| !s.is_empty()) {
        cmd.args(["--resume", id]);
    }
    // Une clé API dans l'environnement ferait facturer l'API au lieu de l'abonnement.
    cmd.env_remove("ANTHROPIC_API_KEY");
    let mut child = no_window(&mut cmd).spawn().map_err(|e| format!("Impossible de lancer Claude Code : {e}"))?;

    // Le message passe par stdin (pas de souci de guillemets ni de longueur).
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(prompt.as_bytes()).s()?;
    }
    let stdout = child.stdout.take().ok_or("Sortie de Claude Code indisponible")?;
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

    let mut session = session_id.clone();
    let mut widget_inputs: HashMap<String, (String, Value)> = HashMap::new();
    let mut result: Option<Value> = None;
    let mut mcp_problem: Option<String> = None;

    for line in BufReader::new(stdout).lines() {
        let Ok(line) = line else { break };
        let Ok(ev) = serde_json::from_str::<Value>(&line) else { continue };
        if let Some(id) = ev["session_id"].as_str() {
            session = Some(id.to_string());
        }
        match ev["type"].as_str().unwrap_or("") {
            "system" if ev["subtype"] == "init" => {
                let ok = ev["mcp_servers"]
                    .as_array()
                    .map(|a| a.iter().any(|s| s["name"] == SERVER && s["status"] == "connected"))
                    .unwrap_or(false);
                if !ok {
                    mcp_problem = Some("Les outils du CRM n'ont pas pu démarrer dans Claude Code.".into());
                }
            }
            "stream_event" => {
                let e = &ev["event"];
                match e["type"].as_str().unwrap_or("") {
                    "content_block_start" => match e["content_block"]["type"].as_str() {
                        Some("text") => emit(json!({ "kind": "text_start" })),
                        Some("tool_use") => {
                            let name = strip_prefix(e["content_block"]["name"].as_str().unwrap_or(""));
                            emit(json!({ "kind": "tool", "id": e["content_block"]["id"], "name": name }));
                        }
                        _ => {}
                    },
                    "content_block_delta" if e["delta"]["type"] == "text_delta" => {
                        emit(json!({ "kind": "text", "text": e["delta"]["text"] }));
                    }
                    _ => {}
                }
            }
            "assistant" => {
                for b in ev["message"]["content"].as_array().into_iter().flatten() {
                    if b["type"] == "tool_use" && tools::WIDGET_TOOLS.contains(&strip_prefix(b["name"].as_str().unwrap_or(""))) {
                        let name = strip_prefix(b["name"].as_str().unwrap_or("")).to_string();
                        widget_inputs.insert(b["id"].as_str().unwrap_or("").to_string(), (name, b["input"].clone()));
                    }
                }
            }
            "user" => {
                for b in ev["message"]["content"].as_array().into_iter().flatten() {
                    if b["type"] != "tool_result" {
                        continue;
                    }
                    let id = b["tool_use_id"].as_str().unwrap_or("").to_string();
                    let is_error = b["is_error"].as_bool().unwrap_or(false);
                    if !is_error {
                        if let Some((name, input)) = widget_inputs.remove(&id) {
                            if let Ok(out) = tools::run(&state, &name, &input) {
                                if let Some(w) = out.widget {
                                    emit(json!({ "kind": "widget", "id": id, "widget": w }));
                                }
                            }
                        }
                    }
                    let mut done = json!({ "kind": "tool_done", "id": id });
                    if is_error {
                        done["error"] = json!("erreur");
                    }
                    emit(done);
                }
            }
            "result" => result = Some(ev.clone()),
            _ => {}
        }
    }

    let child = CHILD.lock().unwrap_or_else(|p| p.into_inner()).take();
    let status = child.and_then(|mut c| c.wait().ok());
    let stderr_text = err_reader.join().unwrap_or_default();

    if CANCEL.load(Ordering::Relaxed) {
        return Ok(json!({ "sessionId": session, "stopReason": "cancelled" }));
    }
    match result {
        Some(r) if !r["is_error"].as_bool().unwrap_or(false) => Ok(json!({ "sessionId": session, "stopReason": "end_turn" })),
        Some(r) => {
            let text = r["result"].as_str().map(String::from).unwrap_or_else(|| r["subtype"].as_str().unwrap_or("erreur").to_string());
            Err(friendly_error(&text))
        }
        None => {
            let detail = stderr_text.lines().rfind(|l| !l.trim().is_empty()).unwrap_or("").to_string();
            if let Some(p) = mcp_problem {
                return Err(p);
            }
            let code = status.and_then(|s| s.code()).map(|c| format!(" (code {c})")).unwrap_or_default();
            Err(if detail.is_empty() { format!("Claude Code s'est arrêté sans répondre{code}.") } else { friendly_error(&detail) })
        }
    }
}

/// Interrompt la réponse en cours (arrêt du processus Claude Code).
pub fn cancel() {
    if let Some(child) = CHILD.lock().unwrap_or_else(|p| p.into_inner()).as_mut() {
        let _ = child.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_mcp_prefix() {
        assert_eq!(strip_prefix("mcp__solocrm__show_widget"), "show_widget");
        assert_eq!(strip_prefix("other"), "other");
    }

    #[test]
    fn login_errors_are_explained() {
        assert_eq!(friendly_error("Not logged in · Please run /login"), NOT_LOGGED_IN);
        assert_eq!(friendly_error("OAuth token has expired. Please obtain a new token or refresh your existing token."), NOT_LOGGED_IN);
    }

    #[test]
    fn login_output_is_parsed() {
        let out = "Opening browser to sign in…\nIf the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?z-abc\nPaste code here if prompted > ";
        assert_eq!(login_url(out).as_deref(), Some("https://claude.ai/oauth/authorize?z-abc"));
        assert_eq!(login_url("Opening browser"), None);
        assert_eq!(login_failure(out), "La connexion n'a pas abouti. Réessaie.");
        assert!(login_failure(&format!("{out}Error: Invalid code")).ends_with("Error: Invalid code"));
    }
}
