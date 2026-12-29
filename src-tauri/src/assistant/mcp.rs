//! Serveur MCP (stdio) intégré à l'exécutable : `solo-crm.exe --mcp-server <dossier>`.
//!
//! Lancé par Claude Code en mode « abonnement Claude » (voir cli.rs) pour
//! exposer les mêmes outils en lecture seule que le mode API (tools.rs).
//! Protocole : JSON-RPC 2.0, un message JSON par ligne sur stdin/stdout ;
//! stdout est réservé au protocole, les journaux vont sur stderr.

use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::{json, Value};

use super::tools;
use crate::db::{open, AppState};

const PROTOCOL_VERSION: &str = "2025-06-18";

pub const FLAG: &str = "--mcp-server";

/// Point d'entrée du mode serveur MCP. Ne revient qu'à la fermeture de stdin.
pub fn serve(dir: PathBuf) -> i32 {
    let _ = dotenvy::from_path(dir.join("crm.env"));
    // Jeton Paperless (coffre Windows) pour les outils de recherche dans Paperless.
    let token = crate::paperless::TOKEN_KEY;
    if crate::mail::env(token).is_none() {
        if let Some(value) = crate::secrets::read(token) {
            std::env::set_var(token, value);
        }
    }
    let conn = match open(&dir.join("crm.db")) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("[solo-crm mcp] base inaccessible : {e}");
            return 1;
        }
    };
    // Statuts « En retard » à jour pour les réponses de l'assistant.
    let _ = crate::billing::refresh_overdue(&conn);
    let _ = crate::quotes::refresh_expired_quotes(&conn);
    let state = AppState { db: Mutex::new(conn), dir, inbox_lock: Mutex::new(()) };
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<Value>(&line) else {
            let _ = writeln!(stdout, "{}", json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": "Parse error" } }));
            let _ = stdout.flush();
            continue;
        };
        if let Some(reply) = handle(&state, &msg) {
            let _ = writeln!(stdout, "{reply}");
            let _ = stdout.flush();
        }
    }
    0
}

/// Définitions au format MCP (inputSchema au lieu de input_schema).
fn mcp_tools() -> Value {
    let defs = tools::definitions();
    Value::Array(
        defs.as_array()
            .unwrap()
            .iter()
            .map(|t| json!({ "name": t["name"], "description": t["description"], "inputSchema": t["input_schema"] }))
            .collect(),
    )
}

fn handle(state: &AppState, msg: &Value) -> Option<Value> {
    let id = msg.get("id").cloned();
    let method = msg["method"].as_str().unwrap_or("");
    // Notification (pas d'id) : aucune réponse.
    let id = id?;
    let result = match method {
        "initialize" => {
            let version = msg["params"]["protocolVersion"].as_str().unwrap_or(PROTOCOL_VERSION).to_string();
            Ok(json!({
                "protocolVersion": version,
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "solo-crm", "version": env!("CARGO_PKG_VERSION") },
                "instructions": "Outils en lecture seule sur les données de Solo CRM. propose_actions affiche des modifications que l'utilisateur valide lui-même.",
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": mcp_tools() })),
        "tools/call" => {
            let name = msg["params"]["name"].as_str().unwrap_or("");
            let args = msg["params"].get("arguments").cloned().unwrap_or_else(|| json!({}));
            Ok(match tools::run(state, name, &args) {
                Ok(out) => json!({ "content": [{ "type": "text", "text": out.text }], "isError": false }),
                Err(e) => json!({ "content": [{ "type": "text", "text": e }], "isError": true }),
            })
        }
        "resources/list" => Ok(json!({ "resources": [] })),
        "prompts/list" => Ok(json!({ "prompts": [] })),
        _ => Err(json!({ "code": -32601, "message": format!("Méthode inconnue : {method}") })),
    };
    Some(match result {
        Ok(r) => json!({ "jsonrpc": "2.0", "id": id, "result": r }),
        Err(e) => json!({ "jsonrpc": "2.0", "id": id, "error": e }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::new_id;

    #[test]
    fn mcp_handshake_list_and_call() {
        let dir = std::env::temp_dir().join(format!("crm-mcp-test-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let state = AppState { db: Mutex::new(open(&dir.join("crm.db")).unwrap()), dir: dir.clone(), inbox_lock: Mutex::new(()) };
        let init = handle(&state, &json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } })).unwrap();
        assert_eq!(init["result"]["protocolVersion"], "2025-03-26");
        assert!(handle(&state, &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).is_none());
        let list = handle(&state, &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" })).unwrap();
        let tools = list["result"]["tools"].as_array().unwrap();
        assert!(tools.iter().any(|t| t["name"] == "crm_overview" && t["inputSchema"]["type"] == "object"));
        let call = handle(&state, &json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "crm_overview", "arguments": {} } })).unwrap();
        assert_eq!(call["result"]["isError"], false);
        let bad = handle(&state, &json!({ "jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": { "name": "query_database", "arguments": { "sql": "DROP TABLE invoice" } } })).unwrap();
        assert_eq!(bad["result"]["isError"], true);
        drop(state);
        let _ = std::fs::remove_dir_all(dir);
    }
}
