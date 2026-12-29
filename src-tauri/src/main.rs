// Pas de console supplémentaire sous Windows en version publiée.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Lancé par Claude Code comme serveur MCP de l'assistant.
    if let Some(code) = solo_crm_lib::run_mcp_server_from_args() {
        std::process::exit(code);
    }
    solo_crm_lib::run()
}
