//! Outils de l'assistant : lecture seule des données du CRM (et de Paperless
//! quand il est configuré), et widgets affichés dans la conversation. Aucun
//! outil n'écrit en base ni n'envoie quoi que ce soit : `propose_actions`
//! (actions.rs) affiche seulement des modifications que l'utilisateur valide.

use chrono::{Datelike, Local, NaiveDate};
use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Value};

use crate::db::*;

/// Tables de connexion/compte, jamais exposées à l'assistant.
pub const HIDDEN_TABLES: &[&str] = &["user", "session", "account", "verification"];

/// Outils dont le résultat s'affiche dans la conversation : en modes Claude
/// Code et Antigravity, l'app les rejoue pour obtenir le widget.
pub const WIDGET_TOOLS: &[&str] = &["show_widget", super::actions::TOOL];

pub struct Output {
    /// Résultat renvoyé à Claude (JSON sérialisé).
    pub text: String,
    /// Widget à afficher dans la conversation.
    pub widget: Option<Value>,
}

fn out(v: Value) -> R<Output> {
    Ok(Output { text: v.to_string(), widget: None })
}

pub fn definitions() -> Value {
    let date = json!({ "type": "string", "description": "Date AAAA-MM-JJ" });
    let limit = json!({ "type": "integer", "description": "Nombre maximal de résultats (défaut 20, max 100)" });
    let mut tools = json!([
        {
            "name": "crm_overview",
            "description": "Vue d'ensemble de l'activité à date : factures impayées ou en retard, brouillons, devis en attente de réponse, tâches et rappels à venir, e-mails reçus récemment, chiffre d'affaires encaissé de l'année, prochaine déclaration URSSAF à faire et position par rapport aux plafonds micro-entreprise et TVA. À appeler en premier pour « quoi de neuf », « points importants », « ce qui arrive ».",
            "input_schema": { "type": "object", "properties": {} }
        },
        {
            "name": "search_contacts",
            "description": "Recherche des contacts (nom, prénom, société, e-mail, téléphone, code). Sans texte, liste les contacts les plus récents. Renvoie pour chacun le nombre de factures et le montant restant dû.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Texte recherché" },
                    "status": { "type": "string", "enum": ["LEAD", "PROSPECT", "CLIENT", "INACTIVE"] },
                    "limit": limit
                }
            }
        },
        {
            "name": "get_contact",
            "description": "Fiche complète d'un contact : coordonnées, notes, historique récent, tâches, factures, devis, cahiers des charges, documents et derniers e-mails.",
            "input_schema": {
                "type": "object",
                "properties": { "contact_id": { "type": "string" } },
                "required": ["contact_id"]
            }
        },
        {
            "name": "list_invoices",
            "description": "Liste des factures avec leur total, filtrable. Les dates filtrent sur la date d'émission (issued_*) ou d'encaissement (paid_*).",
            "input_schema": {
                "type": "object",
                "properties": {
                    "status": { "type": "string", "enum": ["DRAFT", "SENT", "PAID", "OVERDUE", "CANCELLED", "UNPAID"], "description": "UNPAID = envoyées non payées (SENT + OVERDUE)" },
                    "type": { "type": "string", "enum": ["STANDARD", "DEPOSIT", "BALANCE", "CREDIT_NOTE"] },
                    "contact_id": { "type": "string" },
                    "query": { "type": "string", "description": "Numéro, titre ou nom du contact" },
                    "issued_from": date, "issued_to": date, "paid_from": date, "paid_to": date,
                    "limit": limit
                }
            }
        },
        {
            "name": "get_invoice",
            "description": "Détail d'une facture (lignes, total, contact, dates), par identifiant ou par numéro (ex. FAC-DUPONT-003).",
            "input_schema": {
                "type": "object",
                "properties": { "invoice": { "type": "string", "description": "Identifiant ou numéro" } },
                "required": ["invoice"]
            }
        },
        {
            "name": "list_quotes",
            "description": "Liste des devis avec leur total, filtrable par statut, contact ou texte.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "status": { "type": "string", "enum": ["DRAFT", "SENT", "ACCEPTED", "REJECTED", "EXPIRED"] },
                    "contact_id": { "type": "string" },
                    "query": { "type": "string", "description": "Numéro, titre ou nom du contact" },
                    "limit": limit
                }
            }
        },
        {
            "name": "get_quote",
            "description": "Détail d'un devis (lignes, total, contact, factures liées), par identifiant ou par numéro (ex. DEV-DUPONT-002).",
            "input_schema": {
                "type": "object",
                "properties": { "quote": { "type": "string", "description": "Identifiant ou numéro" } },
                "required": ["quote"]
            }
        },
        {
            "name": "list_emails",
            "description": "E-mails reçus des contacts (synchronisés depuis Gmail) et/ou envoyés depuis le CRM, du plus récent au plus ancien, avec un extrait.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "direction": { "type": "string", "enum": ["received", "sent", "all"], "description": "Défaut : all" },
                    "contact_id": { "type": "string" },
                    "query": { "type": "string", "description": "Texte cherché dans l'objet, l'expéditeur ou le destinataire" },
                    "since": date,
                    "limit": limit
                }
            }
        },
        {
            "name": "get_email",
            "description": "Contenu complet d'un e-mail (texte), à partir de l'identifiant donné par list_emails.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "email_id": { "type": "string" },
                    "direction": { "type": "string", "enum": ["received", "sent"] }
                },
                "required": ["email_id", "direction"]
            }
        },
        {
            "name": "fiscal_summary",
            "description": "Suivi fiscal d'une année : chiffre d'affaires encaissé par mois et par période de déclaration URSSAF (avec échéance, cotisations estimées et déclaration notée comme faite ou non), taux de cotisation, plafond micro-entreprise et seuils de TVA avec le pourcentage atteint.",
            "input_schema": {
                "type": "object",
                "properties": { "year": { "type": "integer", "description": "Défaut : année en cours" } }
            }
        },
        {
            "name": "query_database",
            "description": "Requête SQL SQLite en lecture seule (SELECT ou WITH) sur la base du CRM, pour les questions que les autres outils ne couvrent pas (statistiques, regroupements, recherches croisées). 200 lignes au plus ; textes longs tronqués.",
            "input_schema": {
                "type": "object",
                "properties": { "sql": { "type": "string" } },
                "required": ["sql"]
            }
        },
        {
            "name": "show_widget",
            "description": "Affiche un visuel dans la conversation. Types : invoice (aperçu d'une facture : invoice = identifiant ou numéro), quote (aperçu d'un devis : quote), contact (fiche résumée : contact_id), stats (chiffres clés : items[{label, value, hint, tone}]), list (échéances, événements, à faire : items[{title, subtitle, date, href, tone}]), table (columns + rows, hrefs facultatif par ligne), chart (barres : series[{label, value}], unit). tone : neutral, good, warn ou bad. href : lien interne commençant par /dashboard.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "type": { "type": "string", "enum": ["invoice", "quote", "contact", "stats", "list", "table", "chart"] },
                    "title": { "type": "string" },
                    "invoice": { "type": "string" },
                    "quote": { "type": "string" },
                    "contact_id": { "type": "string" },
                    "items": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "label": { "type": "string" },
                                "value": { "type": "string" },
                                "hint": { "type": "string" },
                                "title": { "type": "string" },
                                "subtitle": { "type": "string" },
                                "date": { "type": "string" },
                                "href": { "type": "string" },
                                "tone": { "type": "string", "enum": ["neutral", "good", "warn", "bad"] }
                            }
                        }
                    },
                    "columns": { "type": "array", "items": { "type": "string" } },
                    "rows": { "type": "array", "items": { "type": "array", "items": { "type": "string" } } },
                    "hrefs": { "type": "array", "items": { "type": "string" } },
                    "series": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": { "label": { "type": "string" }, "value": { "type": "number" } },
                            "required": ["label", "value"]
                        }
                    },
                    "unit": { "type": "string", "description": "Ex. € ou %" }
                },
                "required": ["type"]
            }
        }
    ]);
    {
        let list = tools.as_array_mut().unwrap();
        list.insert(list.len() - 1, super::actions::definition());
    }
    if crate::paperless::configured().is_some() {
        let list = tools.as_array_mut().unwrap();
        list.insert(list.len() - 1, json!({
            "name": "paperless_search",
            "description": "Recherche plein texte dans Paperless-ngx, l'archive de documents de l'utilisateur (factures fournisseurs, contrats, courriers, relevés, attestations… et les factures et devis émis par Solo CRM). Cherche dans le titre, le texte OCR et les notes ; syntaxe Paperless : mots en ET, \"expression exacte\", OR, NOT, préfixe*. Sans query : les plus récents. Renvoie id, titre, correspondant, type, date et un extrait. Pour montrer les PDF trouvés, appelle ensuite show_widget type paperless avec leurs ids.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Texte cherché" },
                    "correspondent": { "type": "string", "description": "Nom du correspondant (expéditeur ou client), sans accents ni casse" },
                    "document_type": { "type": "string", "description": "Type de document Paperless (ex. Facture)" },
                    "tag": { "type": "string", "description": "Étiquette" },
                    "from": date.clone(),
                    "to": date.clone(),
                    "limit": { "type": "integer", "description": "Nombre de résultats (défaut 10, max 25)" }
                }
            }
        }));
        list.insert(list.len() - 1, json!({
            "name": "paperless_get_document",
            "description": "Lit un document Paperless : métadonnées, notes et texte complet (OCR, tronqué au-delà de 15 000 caractères). id = identifiant renvoyé par paperless_search.",
            "input_schema": { "type": "object", "properties": { "id": { "type": "integer" } }, "required": ["id"] }
        }));
        let widget = list.last_mut().unwrap();
        widget["description"] = json!(format!("{} paperless : documents Paperless (vignette, ouverture du PDF) : documents = ids renvoyés par paperless_search, 12 au plus.", widget["description"].as_str().unwrap_or_default()));
        widget["input_schema"]["properties"]["type"]["enum"].as_array_mut().unwrap().push(json!("paperless"));
        widget["input_schema"]["properties"]["documents"] = json!({ "type": "array", "items": { "type": "integer" } });
    }
    // Entrées d'outils relayées au fil de la génération (validées à l'exécution).
    for t in tools.as_array_mut().unwrap() {
        t["eager_input_streaming"] = json!(true);
    }
    tools
}

pub fn run(state: &AppState, name: &str, input: &Value) -> R<Output> {
    match name {
        "query_database" => return query_database(state, input),
        // Paperless : appels réseau, sans tenir la base.
        "paperless_search" => return out(crate::paperless_search::tool_search(input)?),
        "paperless_get_document" => return out(crate::paperless_search::tool_document(input)?),
        "show_widget" if input["type"] == "paperless" => {
            let widget = crate::paperless_search::widget(input, text(&input["title"], 120))?;
            return Ok(Output { text: json!({ "affiché": true }).to_string(), widget: Some(widget) });
        }
        super::actions::TOOL => {
            let conn = lock(state)?;
            let uid = user_id(&conn)?;
            let (result, widget) = super::actions::propose(&conn, &uid, input)?;
            return Ok(Output { text: result.to_string(), widget: Some(widget) });
        }
        "show_widget" => {
            let conn = lock(state)?;
            let uid = user_id(&conn)?;
            let widget = widget(&conn, &uid, input)?;
            return Ok(Output { text: json!({ "affiché": true }).to_string(), widget: Some(widget) });
        }
        _ => {}
    }
    let conn = lock(state)?;
    let uid = user_id(&conn)?;
    match name {
        "crm_overview" => overview(&conn, &uid),
        "search_contacts" => search_contacts(&conn, &uid, input),
        "get_contact" => get_contact(&conn, &uid, &req_str(input, "contact_id")?),
        "list_invoices" => list_invoices(&conn, &uid, input),
        "get_invoice" => out(invoice_detail(&conn, &uid, &req_str(input, "invoice")?)?),
        "list_quotes" => list_quotes(&conn, &uid, input),
        "get_quote" => out(quote_detail(&conn, &uid, &req_str(input, "quote")?)?),
        "list_emails" => list_emails(&conn, &uid, input),
        "get_email" => get_email(&conn, &uid, input),
        "fiscal_summary" => {
            let year = input["year"].as_i64().map(|y| y as i32).unwrap_or_else(|| Local::now().year());
            out(fiscal(&conn, &uid, year)?)
        }
        _ => Err(format!("Outil inconnu : {name}")),
    }
}

// ── Utilitaires ─────────────────────────────────────────────────────────────

fn opt_str(input: &Value, key: &str) -> Option<String> {
    input[key].as_str().map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

fn req_str(input: &Value, key: &str) -> R<String> {
    opt_str(input, key).ok_or_else(|| format!("Paramètre manquant : {key}"))
}

fn limit(input: &Value) -> usize {
    input["limit"].as_u64().unwrap_or(20).clamp(1, 100) as usize
}

fn today() -> NaiveDate {
    Local::now().date_naive()
}

/// Date (locale) d'une valeur ISO stockée en base.
fn day(iso: &str) -> Option<NaiveDate> {
    parse_iso(iso).map(|d| d.with_timezone(&Local).date_naive())
}

fn input_day(input: &Value, key: &str) -> R<Option<NaiveDate>> {
    match opt_str(input, key) {
        None => Ok(None),
        Some(s) => NaiveDate::parse_from_str(&s[..s.len().min(10)], "%Y-%m-%d")
            .map(Some)
            .map_err(|_| format!("{key} : date AAAA-MM-JJ attendue")),
    }
}

fn contains_ci(hay: &str, needle: &str) -> bool {
    fold(hay).contains(&fold(needle))
}

/// Minuscules sans accents, pour les recherches.
fn fold(s: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    s.nfd().filter(|c| !unicode_normalization::char::is_combining_mark(*c)).collect::<String>().to_lowercase()
}

fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        format!("{}… [tronqué]", s.chars().take(max).collect::<String>())
    }
}

/// Texte brut d'un HTML d'e-mail (balises retirées, entités courantes décodées).
fn html_to_text(html: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    let mut tag = String::new();
    let mut skip = false;
    for c in html.chars() {
        if in_tag {
            if c == '>' {
                in_tag = false;
                let t = tag.trim().to_lowercase();
                let name: String = t.trim_start_matches('/').chars().take_while(|c| c.is_alphanumeric()).collect();
                if name == "style" || name == "script" {
                    skip = !t.starts_with('/');
                }
                if matches!(name.as_str(), "br" | "p" | "div" | "tr" | "li" | "h1" | "h2" | "h3" | "table") {
                    out.push('\n');
                }
                tag.clear();
            } else {
                tag.push(c);
            }
        } else if c == '<' {
            in_tag = true;
        } else if !skip {
            out.push(c);
        }
    }
    let out = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    let lines: Vec<&str> = out.lines().map(str::trim).collect();
    let mut text = lines.join("\n");
    while text.contains("\n\n\n") {
        text = text.replace("\n\n\n", "\n\n");
    }
    text.trim().to_string()
}

fn contact_href(id: &str) -> String {
    format!("/dashboard/contacts/{id}")
}

// ── Factures et devis ───────────────────────────────────────────────────────

/// Facture envoyée non payée, ou avoir encore à rembourser (pas un avoir qui a
/// soldé une facture jamais encaissée).
fn is_unpaid(inv: &Obj) -> bool {
    matches!(get_str(inv, "status").as_deref(), Some("SENT") | Some("OVERDUE")) && get_f64(inv, "settled") == 0.0
}

/// Résumé d'une facture : total, contact, lien, retard éventuel.
fn invoice_summary(inv: &Obj) -> Value {
    let total = round2(lines_total(inv.get("lines")));
    let contact = inv.get("contact").and_then(|c| c.as_object());
    let status = get_str(inv, "status").unwrap_or_default();
    let due = get_str(inv, "dueDate").and_then(|d| day(&d));
    let unpaid = is_unpaid(inv);
    let days_late = match (unpaid, due) {
        (true, Some(d)) if d < today() => Some((today() - d).num_days()),
        _ => None,
    };
    let id = get_str(inv, "id").unwrap_or_default();
    let cid = get_str(inv, "contactId").unwrap_or_default();
    json!({
        "id": id,
        "number": inv.get("number"),
        "title": inv.get("title"),
        "type": inv.get("type"),
        "status": status,
        "issuedAt": inv.get("issuedAt"),
        "dueDate": inv.get("dueDate"),
        "paidAt": inv.get("paidAt"),
        "total": total,
        "totalTTC": crate::vat::gross_total(inv.get("lines")),
        "unpaid": unpaid,
        "contactId": cid,
        "contactName": contact.map(contact_name),
        "daysLate": days_late,
        "href": format!("/dashboard/contacts/{cid}/invoices/{id}"),
    })
}

fn load_invoices(conn: &Connection, uid: &str) -> R<Vec<Obj>> {
    let mut list = rows(
        conn,
        &format!(
            "SELECT *, {} AS settled FROM invoice WHERE userId = ? ORDER BY issuedAt DESC, createdAt DESC",
            crate::billing::SETTLED_CREDIT_SQL
        ),
        [uid],
    )?;
    attach_children(conn, &mut list, "lines", "invoice_line", "invoiceId", "createdAt, rowid")?;
    attach_one(conn, &mut list, "contact", "contact", "contactId", "id, firstName, lastName, company, email")?;
    Ok(list)
}

fn load_quotes(conn: &Connection, uid: &str) -> R<Vec<Obj>> {
    let mut list = rows(conn, "SELECT * FROM quote WHERE userId = ? ORDER BY issuedAt DESC, createdAt DESC", [uid])?;
    attach_children(conn, &mut list, "lines", "quote_line", "quoteId", "createdAt, rowid")?;
    attach_one(conn, &mut list, "contact", "contact", "contactId", "id, firstName, lastName, company, email")?;
    Ok(list)
}

fn quote_summary(q: &Obj) -> Value {
    let id = get_str(q, "id").unwrap_or_default();
    let cid = get_str(q, "contactId").unwrap_or_default();
    let age = get_str(q, "issuedAt").and_then(|d| day(&d)).map(|d| (today() - d).num_days());
    json!({
        "id": id,
        "number": q.get("number"),
        "title": q.get("title"),
        "status": q.get("status"),
        "issuedAt": q.get("issuedAt"),
        "daysSinceIssued": age,
        "validUntil": q.get("validUntil"),
        "reminderCount": q.get("reminderCount"),
        "total": round2(lines_total(q.get("lines"))),
        "totalTTC": crate::vat::gross_total(q.get("lines")),
        "contactId": cid,
        "contactName": q.get("contact").and_then(|c| c.as_object()).map(contact_name),
        "href": format!("/dashboard/contacts/{cid}/quotes/{id}"),
    })
}

fn date_in(value: Option<String>, from: Option<NaiveDate>, to: Option<NaiveDate>) -> bool {
    if from.is_none() && to.is_none() {
        return true;
    }
    let Some(d) = value.and_then(|v| day(&v)) else { return false };
    from.is_none_or(|f| d >= f) && to.is_none_or(|t| d <= t)
}

fn list_invoices(conn: &Connection, uid: &str, input: &Value) -> R<Output> {
    let status = opt_str(input, "status");
    let kind = opt_str(input, "type");
    let contact = opt_str(input, "contact_id");
    let query = opt_str(input, "query");
    let (issued_from, issued_to) = (input_day(input, "issued_from")?, input_day(input, "issued_to")?);
    let (paid_from, paid_to) = (input_day(input, "paid_from")?, input_day(input, "paid_to")?);
    let all = load_invoices(conn, uid)?;
    let matching: Vec<Value> = all
        .iter()
        .filter(|inv| {
            let st = get_str(inv, "status").unwrap_or_default();
            match status.as_deref() {
                Some("UNPAID") => is_unpaid(inv),
                Some(s) => st == s,
                None => true,
            }
        })
        .filter(|inv| kind.as_ref().is_none_or(|k| get_str(inv, "type").as_ref() == Some(k)))
        .filter(|inv| contact.as_ref().is_none_or(|c| get_str(inv, "contactId").as_ref() == Some(c)))
        .filter(|inv| date_in(get_str(inv, "issuedAt"), issued_from, issued_to))
        .filter(|inv| date_in(get_str(inv, "paidAt"), paid_from, paid_to))
        .filter(|inv| {
            query.as_ref().is_none_or(|q| {
                let name = inv.get("contact").and_then(|c| c.as_object()).map(contact_name).unwrap_or_default();
                let hay = format!("{} {} {name}", get_str(inv, "number").unwrap_or_default(), get_str(inv, "title").unwrap_or_default());
                contains_ci(&hay, q)
            })
        })
        .map(invoice_summary)
        .collect();
    let total: f64 = matching.iter().filter_map(|i| i["total"].as_f64()).sum();
    let n = matching.len();
    out(json!({
        "count": n,
        "sumOfTotals": round2(total),
        "invoices": matching.into_iter().take(limit(input)).collect::<Vec<_>>(),
    }))
}

fn list_quotes(conn: &Connection, uid: &str, input: &Value) -> R<Output> {
    let status = opt_str(input, "status");
    let contact = opt_str(input, "contact_id");
    let query = opt_str(input, "query");
    let matching: Vec<Value> = load_quotes(conn, uid)?
        .iter()
        .filter(|q| status.as_ref().is_none_or(|s| get_str(q, "status").as_ref() == Some(s)))
        .filter(|q| contact.as_ref().is_none_or(|c| get_str(q, "contactId").as_ref() == Some(c)))
        .filter(|q| {
            query.as_ref().is_none_or(|s| {
                let name = q.get("contact").and_then(|c| c.as_object()).map(contact_name).unwrap_or_default();
                contains_ci(&format!("{} {} {name}", get_str(q, "number").unwrap_or_default(), get_str(q, "title").unwrap_or_default()), s)
            })
        })
        .map(quote_summary)
        .collect();
    let total: f64 = matching.iter().filter_map(|q| q["total"].as_f64()).sum();
    let n = matching.len();
    out(json!({ "count": n, "sumOfTotals": round2(total), "quotes": matching.into_iter().take(limit(input)).collect::<Vec<_>>() }))
}

fn find_doc(conn: &Connection, uid: &str, table: &str, key: &str) -> R<Obj> {
    let found = row(
        conn,
        &format!("SELECT * FROM \"{table}\" WHERE userId = ?1 AND (id = ?2 OR number = ?2 COLLATE NOCASE)"),
        [uid, key],
    )?;
    found.ok_or_else(|| {
        let what = if table == "invoice" { "Facture" } else { "Devis" };
        format!("{what} introuvable : {key}")
    })
}

fn lines_json(doc: &Obj) -> Value {
    let lines = doc.get("lines").and_then(|l| l.as_array()).cloned().unwrap_or_default();
    Value::Array(
        lines
            .iter()
            .map(|l| {
                let unit = l["unitPrice"].as_f64().unwrap_or(0.0);
                let qty = l["quantity"].as_f64().unwrap_or(0.0);
                json!({ "label": l["label"], "quantity": qty, "unitPrice": unit, "vatRate": l["vatRate"], "total": round2(unit * qty) })
            })
            .collect(),
    )
}

fn invoice_detail(conn: &Connection, uid: &str, key: &str) -> R<Value> {
    let inv = find_doc(conn, uid, "invoice", key)?;
    let mut list = vec![inv];
    attach_children(conn, &mut list, "lines", "invoice_line", "invoiceId", "createdAt, rowid")?;
    attach_one(conn, &mut list, "contact", "contact", "contactId", "id, firstName, lastName, company, email")?;
    let inv = list.remove(0);
    let mut v = invoice_summary(&inv);
    v["lines"] = lines_json(&inv);
    v["vatMention"] = inv.get("vatMention").cloned().unwrap_or(Value::Null);
    v["vatTreatment"] = json!(crate::vat::treatment_of(&inv));
    v["contactEmail"] = inv.get("contact").map(|c| c["email"].clone()).unwrap_or(Value::Null);
    if let Some(qid) = get_str(&inv, "quoteId") {
        v["quote"] = row(conn, "SELECT id, number, title FROM quote WHERE id = ?", [qid])?.map(Value::Object).unwrap_or(Value::Null);
    }
    Ok(v)
}

fn quote_detail(conn: &Connection, uid: &str, key: &str) -> R<Value> {
    let q = find_doc(conn, uid, "quote", key)?;
    let mut list = vec![q];
    attach_children(conn, &mut list, "lines", "quote_line", "quoteId", "createdAt, rowid")?;
    attach_one(conn, &mut list, "contact", "contact", "contactId", "id, firstName, lastName, company, email")?;
    let q = list.remove(0);
    let mut v = quote_summary(&q);
    v["lines"] = lines_json(&q);
    v["dailyRate"] = q.get("dailyRate").cloned().unwrap_or(Value::Null);
    v["invoices"] = Value::Array(
        rows(conn, "SELECT id, number, type, status FROM invoice WHERE quoteId = ?", [get_str(&q, "id").unwrap_or_default()])?
            .into_iter()
            .map(Value::Object)
            .collect(),
    );
    Ok(v)
}

// ── Contacts ────────────────────────────────────────────────────────────────

fn search_contacts(conn: &Connection, uid: &str, input: &Value) -> R<Output> {
    let query = opt_str(input, "query");
    let status = opt_str(input, "status");
    let contacts = rows(conn, "SELECT * FROM contact WHERE userId = ? ORDER BY updatedAt DESC", [uid])?;
    let invoices = load_invoices(conn, uid)?;
    let matching: Vec<Value> = contacts
        .iter()
        .filter(|c| status.as_ref().is_none_or(|s| get_str(c, "status").as_ref() == Some(s)))
        .filter(|c| {
            query.as_ref().is_none_or(|q| {
                let hay = ["firstName", "lastName", "company", "email", "phone", "code"]
                    .iter()
                    .filter_map(|k| get_str(c, k))
                    .collect::<Vec<_>>()
                    .join(" ");
                // Chaque mot doit apparaître (« jean dupont », « dupont sarl »).
                q.split_whitespace().all(|w| contains_ci(&hay, w))
            })
        })
        .map(|c| {
            let id = get_str(c, "id").unwrap_or_default();
            let mine: Vec<&Obj> = invoices.iter().filter(|i| get_str(i, "contactId").as_deref() == Some(id.as_str())).collect();
            let due: f64 = mine
                .iter()
                .filter(|i| is_unpaid(i))
                .map(|i| crate::vat::gross_total(i.get("lines")))
                .sum();
            json!({
                "id": id,
                "name": contact_name(c),
                "type": c.get("type"),
                "status": c.get("status"),
                "company": c.get("company"),
                "email": c.get("email"),
                "phone": c.get("phone"),
                "code": c.get("code"),
                "invoiceCount": mine.len(),
                "amountDue": round2(due),
                "updatedAt": c.get("updatedAt"),
                "href": contact_href(&id),
            })
        })
        .collect();
    let n = matching.len();
    out(json!({ "count": n, "contacts": matching.into_iter().take(limit(input)).collect::<Vec<_>>() }))
}

fn get_contact(conn: &Connection, uid: &str, id: &str) -> R<Output> {
    let c = row(conn, "SELECT * FROM contact WHERE id = ? AND userId = ?", [id, uid])?
        .ok_or_else(|| format!("Contact introuvable : {id}"))?;
    let events: Vec<Value> = rows(
        conn,
        "SELECT type, content, fromStatus, toStatus, createdAt FROM contact_event WHERE contactId = ? ORDER BY createdAt DESC LIMIT 15",
        [id],
    )?
    .into_iter()
    .map(|mut e| {
        if let Some(Value::String(s)) = e.get("content") {
            let t = truncate(s, 400);
            e.insert("content".into(), Value::String(t));
        }
        Value::Object(e)
    })
    .collect();
    let tasks = rows(conn, "SELECT title, description, status, dueDate FROM task WHERE contactId = ? ORDER BY COALESCE(dueDate, createdAt)", [id])?;
    let invoices: Vec<Value> = load_invoices(conn, uid)?
        .iter()
        .filter(|i| get_str(i, "contactId").as_deref() == Some(id))
        .map(invoice_summary)
        .collect();
    let quotes: Vec<Value> = load_quotes(conn, uid)?
        .iter()
        .filter(|q| get_str(q, "contactId").as_deref() == Some(id))
        .map(quote_summary)
        .collect();
    let specs = rows(conn, "SELECT id, title, updatedAt FROM specification WHERE contactId = ? ORDER BY updatedAt DESC", [id])?;
    let docs = rows(conn, "SELECT name, contentType, size, createdAt FROM contact_document WHERE contactId = ? ORDER BY createdAt DESC", [id])?;
    let received = rows(
        conn,
        "SELECT id, fromEmail, subject, receivedAt FROM received_email WHERE contactId = ? ORDER BY receivedAt DESC LIMIT 5",
        [id],
    )?;
    let sent = rows(
        conn,
        "SELECT id, \"to\", subject, kind, status, createdAt FROM email_log WHERE contactId = ? AND status != 'DRAFT' ORDER BY createdAt DESC LIMIT 5",
        [id],
    )?;
    let mut contact = c.clone();
    contact.insert("name".into(), Value::String(contact_name(&c)));
    contact.insert("href".into(), Value::String(contact_href(id)));
    out(json!({
        "contact": contact,
        "recentEvents": events,
        "tasks": tasks,
        "invoices": invoices,
        "quotes": quotes,
        "specifications": specs,
        "documents": docs,
        "lastReceivedEmails": received,
        "lastSentEmails": sent,
    }))
}

// ── E-mails ─────────────────────────────────────────────────────────────────

fn list_emails(conn: &Connection, uid: &str, input: &Value) -> R<Output> {
    let direction = opt_str(input, "direction").unwrap_or_else(|| "all".into());
    let contact = opt_str(input, "contact_id");
    let query = opt_str(input, "query");
    let since = input_day(input, "since")?;
    let names: std::collections::HashMap<String, String> = rows(conn, "SELECT id, firstName, lastName, company FROM contact WHERE userId = ?", [uid])?
        .iter()
        .map(|c| (get_str(c, "id").unwrap_or_default(), contact_name(c)))
        .collect();
    let mut list: Vec<(String, Value)> = Vec::new();
    if direction != "sent" {
        for e in rows(conn, "SELECT id, fromName, fromEmail, subject, text, html, attachments, receivedAt, contactId FROM received_email WHERE userId = ?", [uid])? {
            let date = get_str(&e, "receivedAt").unwrap_or_default();
            let text = get_str(&e, "text").or_else(|| get_str(&e, "html").map(|h| html_to_text(&h))).unwrap_or_default();
            let cid = get_str(&e, "contactId").unwrap_or_default();
            list.push((date.clone(), json!({
                "id": e.get("id"),
                "direction": "received",
                "date": date,
                "from": format!("{} <{}>", get_str(&e, "fromName").unwrap_or_default(), get_str(&e, "fromEmail").unwrap_or_default()),
                "subject": e.get("subject"),
                "snippet": truncate(&text.split_whitespace().collect::<Vec<_>>().join(" "), 240),
                "attachments": e.get("attachments").and_then(|a| a.as_array()).map(|a| a.len()).unwrap_or(0),
                "contactId": cid,
                "contactName": names.get(&cid),
            })));
        }
    }
    if direction != "received" {
        for e in rows(conn, "SELECT id, \"to\", subject, body, html, kind, status, error, createdAt, contactId FROM email_log WHERE userId = ? AND status != 'DRAFT'", [uid])? {
            let date = get_str(&e, "createdAt").unwrap_or_default();
            let text = get_str(&e, "body").filter(|b| !b.is_empty()).unwrap_or_else(|| html_to_text(&get_str(&e, "html").unwrap_or_default()));
            let cid = get_str(&e, "contactId").unwrap_or_default();
            list.push((date.clone(), json!({
                "id": e.get("id"),
                "direction": "sent",
                "date": date,
                "to": e.get("to"),
                "subject": e.get("subject"),
                "kind": e.get("kind"),
                "status": e.get("status"),
                "error": e.get("error"),
                "snippet": truncate(&text.split_whitespace().collect::<Vec<_>>().join(" "), 240),
                "contactId": if cid.is_empty() { Value::Null } else { json!(cid) },
                "contactName": names.get(&cid),
            })));
        }
    }
    list.retain(|(date, e)| {
        contact.as_ref().is_none_or(|c| e["contactId"].as_str() == Some(c.as_str()))
            && since.is_none_or(|s| day(date).is_some_and(|d| d >= s))
            && query.as_ref().is_none_or(|q| {
                let hay = format!("{} {} {} {}", e["subject"].as_str().unwrap_or(""), e["from"].as_str().unwrap_or(""), e["to"].as_str().unwrap_or(""), e["contactName"].as_str().unwrap_or(""));
                contains_ci(&hay, q)
            })
    });
    list.sort_by(|a, b| b.0.cmp(&a.0));
    let n = list.len();
    out(json!({ "count": n, "emails": list.into_iter().take(limit(input)).map(|(_, e)| e).collect::<Vec<_>>() }))
}

fn get_email(conn: &Connection, uid: &str, input: &Value) -> R<Output> {
    let id = req_str(input, "email_id")?;
    let received = req_str(input, "direction")? == "received";
    if received {
        let e = row(conn, "SELECT * FROM received_email WHERE id = ? AND userId = ?", [&id, uid])?
            .ok_or_else(|| "E-mail introuvable".to_string())?;
        let text = get_str(&e, "text").filter(|t| !t.trim().is_empty()).or_else(|| get_str(&e, "html").map(|h| html_to_text(&h))).unwrap_or_default();
        let attachments: Vec<Value> = e
            .get("attachments")
            .and_then(|a| a.as_array())
            .map(|a| a.iter().map(|x| json!({ "name": x["filename"].clone().as_str().map(String::from).or(x["name"].as_str().map(String::from)) })).collect())
            .unwrap_or_default();
        out(json!({
            "from": format!("{} <{}>", get_str(&e, "fromName").unwrap_or_default(), get_str(&e, "fromEmail").unwrap_or_default()),
            "to": e.get("to"),
            "subject": e.get("subject"),
            "date": e.get("receivedAt"),
            "contactId": e.get("contactId"),
            "attachments": attachments,
            "text": truncate(&text, 10_000),
        }))
    } else {
        let e = row(conn, "SELECT * FROM email_log WHERE id = ? AND userId = ?", [&id, uid])?
            .ok_or_else(|| "E-mail introuvable".to_string())?;
        let text = get_str(&e, "body").filter(|b| !b.trim().is_empty()).unwrap_or_else(|| html_to_text(&get_str(&e, "html").unwrap_or_default()));
        out(json!({
            "to": e.get("to"),
            "subject": e.get("subject"),
            "date": e.get("createdAt"),
            "kind": e.get("kind"),
            "status": e.get("status"),
            "contactId": e.get("contactId"),
            "text": truncate(&text, 10_000),
        }))
    }
}

// ── Fiscal ──────────────────────────────────────────────────────────────────
/// mettre les deux à jour ensemble).
fn last_day(year: i32, month: u32) -> NaiveDate {
    let (y, m) = if month == 12 { (year + 1, 1) } else { (year, month + 1) };
    NaiveDate::from_ymd_opt(y, m, 1).unwrap() - chrono::Duration::days(1)
}

/// Encaissements de l'année : (date locale, montant) par facture payée et par
/// recette hors CRM (livre des recettes), comme le suivi fiscal.
fn paid_entries(conn: &Connection, uid: &str, year: i32) -> R<Vec<(NaiveDate, f64)>> {
    // Marge d'un jour autour de l'année : le filtre exact se fait en date locale.
    let start = format!("{:04}-12-31T00:00:00.000Z", year - 1);
    let end = format!("{:04}-01-02T00:00:00.000Z", year + 1);
    let mut list = rows(
        conn,
        "SELECT id, paidAt FROM invoice WHERE userId = ? AND paidAt IS NOT NULL AND paidAt >= ? AND paidAt < ?",
        [uid, &start, &end],
    )?;
    attach_children(conn, &mut list, "lines", "invoice_line", "invoiceId", "rowid")?;
    let mut out: Vec<(NaiveDate, f64)> = list
        .iter()
        .filter_map(|i| Some((day(&get_str(i, "paidAt")?)?, lines_total(i.get("lines")))))
        .collect();
    // Recettes hors CRM : date seule « AAAA-MM-JJ ».
    let (y0, y1) = (format!("{year:04}-01-01"), format!("{:04}-01-01", year + 1));
    for r in crate::receipts::external_receipts(conn, uid, &y0, &y1)? {
        let d = get_str(&r, "paidAt").and_then(|p| NaiveDate::parse_from_str(p.get(..10)?, "%Y-%m-%d").ok());
        if let Some(d) = d {
            out.push((d, r.get("amount").and_then(|a| a.as_f64()).unwrap_or(0.0)));
        }
    }
    out.retain(|(d, _)| d.year() == year);
    Ok(out)
}

fn fiscal(conn: &Connection, uid: &str, year: i32) -> R<Value> {
    let settings = row(conn, "SELECT declarationFrequency, activityType, versementLiberatoire, artisan FROM fiscal_settings WHERE userId = ?", [uid])?;
    let frequency = settings.as_ref().and_then(|s| get_str(s, "declarationFrequency")).unwrap_or_else(|| "MONTHLY".into());
    let activity = settings.as_ref().and_then(|s| get_str(s, "activityType")).unwrap_or_else(|| "SERVICES".into());
    let flag = |k: &str| settings.as_ref().map(|s| get_f64(s, k) != 0.0).unwrap_or(false);
    let (vl, artisan) = (flag("versementLiberatoire"), flag("artisan"));
    let entries = paid_entries(conn, uid, year)?;
    // Chaque encaissement est soumis au taux en vigueur à sa date ; chaque
    // montant de la déclaration est arrondi à l'euro, comme à l'Urssaf.
    let month_total = |m: u32| -> f64 { entries.iter().filter(|(d, _)| d.month() == m).map(|(_, a)| a).sum() };
    let decl = |months: std::ops::RangeInclusive<u32>| -> Value {
        let list: Vec<(NaiveDate, f64)> = entries.iter().filter(|(d, _)| months.contains(&d.month())).cloned().collect();
        let (c, f, v) = crate::urssaf::declaration(&activity, artisan, vl, &list);
        json!({ "cotisations": c, "cfp": f, "versementLiberatoire": v, "total": c + f + v })
    };
    let mut rates: Vec<Value> = Vec::new();
    let mut last = None;
    for m in 1..=12u32 {
        let first = NaiveDate::from_ymd_opt(year, m, 1).unwrap();
        let r = crate::urssaf::cotisation_rate(&activity, first);
        if last != Some(r) {
            rates.push(json!({ "from": first.to_string(), "ratePercent": r }));
            last = Some(r);
        }
    }
    let jan = NaiveDate::from_ymd_opt(year, 1, 1).unwrap();
    let months: Vec<Value> = (1..=12).map(|m| json!({ "month": m, "revenue": round2(month_total(m)) })).collect();
    let total: f64 = entries.iter().map(|(_, a)| a).sum();
    let now = today();
    let declarations = crate::declarations::list(conn, uid)?;
    let declared = |period: u32| -> Value {
        declarations
            .iter()
            .find(|d| d["frequency"] == frequency.as_str() && d["year"] == year && d["period"] == period)
            .map(|d| json!({ "declaredAt": d["declaredAt"], "revenue": d["revenue"], "amountPaid": d["amount"] }))
            .unwrap_or(Value::Null)
    };
    let late = |deadline: NaiveDate, done: &Value| deadline < now && done.is_null() && crate::urssaf::is_tracked(deadline);
    let periods: Vec<Value> = if frequency == "QUARTERLY" {
        (0..4)
            .map(|q| {
                let first = q * 3 + 1;
                let brut: f64 = (first..first + 3).map(month_total).sum();
                let d = decl(first..=first + 2);
                let deadline = crate::urssaf::deadline(year, first + 2);
                let done = declared(q + 1);
                json!({
                    "label": format!("T{} {year}", q + 1),
                    "periodEnd": last_day(year, first + 2).to_string(),
                    "deadline": deadline.to_string(),
                    "revenue": round2(brut),
                    "estimatedContributions": d["total"],
                    "breakdown": d,
                    "deadlinePassed": deadline < now,
                    "late": late(deadline, &done),
                    "declared": done,
                })
            })
            .collect()
    } else {
        (1..=12u32)
            .map(|m| {
                let brut = month_total(m);
                let d = decl(m..=m);
                let deadline = crate::urssaf::deadline(year, m);
                let done = declared(m);
                json!({
                    "label": format!("{m:02}/{year}"),
                    "periodEnd": last_day(year, m).to_string(),
                    "deadline": deadline.to_string(),
                    "revenue": round2(brut),
                    "estimatedContributions": d["total"],
                    "breakdown": d,
                    "deadlinePassed": deadline < now,
                    "late": late(deadline, &done),
                    "declared": done,
                })
            })
            .collect()
    };
    let (crate::urssaf::Thresholds { plafond, tva, tva_majore }, exact) = crate::urssaf::thresholds(year, &activity);
    let pct = |limit: f64| round2(total / limit * 100.0);
    Ok(json!({
        "year": year,
        "activityType": activity,
        "declarationFrequency": frequency,
        "cotisationRates": rates,
        "cfpRatePercent": crate::urssaf::cfp_rate(&activity, artisan, jan),
        "versementLiberatoireRatePercent": crate::urssaf::vl_rate(&activity, vl),
        "declaredNote": "declared = ce que l'utilisateur a noté comme déclaré à l'Urssaf (null : pas marqué ; avant le suivi, lancé fin décembre 2026, cela ne veut pas dire oublié). late = échéance suivie dépassée sans déclaration notée",
        "contributionsNote": "Taux officiels par date d'encaissement. estimatedContributions = total payé à l'Urssaf (cotisations + CFP + versement libératoire si opté), arrondi à l'euro par déclaration",
        "revenue": round2(total),
        "estimatedContributions": periods.iter().map(|p| p["estimatedContributions"].as_f64().unwrap_or(0.0)).sum::<f64>(),
        "months": months,
        "declarationPeriods": periods,
        "thresholds": {
            "microPlafond": plafond, "microPlafondPercentReached": pct(plafond),
            "tvaFranchise": tva, "tvaFranchisePercentReached": pct(tva),
            "tvaMajore": tva_majore, "tvaMajorePercentReached": pct(tva_majore),
            "exactForYear": exact,
        },
        "href": "/dashboard/administratif/fiscal",
    }))
}

// ── Vue d'ensemble ──────────────────────────────────────────────────────────

fn overview(conn: &Connection, uid: &str) -> R<Output> {
    let now = today();
    let invoices = load_invoices(conn, uid)?;
    let summaries: Vec<Value> = invoices.iter().map(invoice_summary).collect();
    let unpaid: Vec<&Value> = summaries.iter().filter(|i| i["unpaid"] == true).collect();
    let mut unpaid_sorted = unpaid.clone();
    unpaid_sorted.sort_by(|a, b| a["dueDate"].as_str().unwrap_or("9").cmp(b["dueDate"].as_str().unwrap_or("9")));
    let late: Vec<&&Value> = unpaid_sorted.iter().filter(|i| !i["daysLate"].is_null()).collect();
    let drafts: Vec<&Value> = summaries.iter().filter(|i| i["status"] == "DRAFT").collect();

    let quotes: Vec<Value> = load_quotes(conn, uid)?.iter().map(quote_summary).collect();
    let pending_quotes: Vec<&Value> = quotes.iter().filter(|q| q["status"] == "SENT").collect();
    let draft_quotes = quotes.iter().filter(|q| q["status"] == "DRAFT").count();

    let horizon = now + chrono::Duration::days(30);
    let reminders: Vec<Value> = rows(conn, "SELECT title, description, date FROM calendar_reminder WHERE userId = ? ORDER BY date", [uid])?
        .into_iter()
        .filter(|r| get_str(r, "date").and_then(|d| day(&d)).is_some_and(|d| d >= now - chrono::Duration::days(7) && d <= horizon))
        .map(Value::Object)
        .collect();
    let mut tasks = rows(
        conn,
        "SELECT t.title, t.status, t.dueDate, t.contactId, c.firstName, c.lastName, c.company FROM task t JOIN contact c ON c.id = t.contactId
         WHERE t.userId = ? AND t.status != 'DONE' ORDER BY COALESCE(t.dueDate, '9999'), t.createdAt LIMIT 20",
        [uid],
    )?;
    for t in tasks.iter_mut() {
        let name = contact_name(t);
        for k in ["firstName", "lastName", "company"] {
            t.remove(k);
        }
        t.insert("contactName".into(), Value::String(name));
    }
    let since = crate::db::iso((Local::now() - chrono::Duration::days(14)).with_timezone(&chrono::Utc));
    let emails: Vec<Value> = rows(
        conn,
        "SELECT r.id, r.fromName, r.fromEmail, r.subject, r.receivedAt, r.contactId, c.firstName, c.lastName, c.company
         FROM received_email r JOIN contact c ON c.id = r.contactId WHERE r.userId = ? AND r.receivedAt >= ? ORDER BY r.receivedAt DESC LIMIT 10",
        [uid, &since],
    )?
    .into_iter()
    .map(|e| json!({ "id": e["id"], "from": e["fromName"].as_str().unwrap_or(e["fromEmail"].as_str().unwrap_or("")), "subject": e["subject"], "receivedAt": e["receivedAt"], "contactId": e["contactId"], "contactName": contact_name(&e) }))
    .collect();

    let fiscal = fiscal(conn, uid, now.year())?;
    // Première période terminée et pas encore marquée comme déclarée, retard
    // compris. En janvier, décembre ou T4 relève de l'année précédente.
    let previous = self::fiscal(conn, uid, now.year() - 1)?;
    let next_declaration = [&previous, &fiscal]
        .into_iter()
        .filter_map(|f| f["declarationPeriods"].as_array())
        .flatten()
        .find(|p| {
            let date = |k: &str| p[k].as_str().and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok());
            p["declared"].is_null() && date("periodEnd").is_some_and(|d| d < now) && date("deadline").is_some_and(crate::urssaf::is_tracked)
        })
        .cloned();
    let by_status = rows(conn, "SELECT status, COUNT(*) AS n FROM contact WHERE userId = ? GROUP BY status", [uid])?;

    let sum = |list: &[&Value]| round2(list.iter().filter_map(|i| i["total"].as_f64()).sum());
    out(json!({
        "today": now.to_string(),
        "unpaidInvoices": { "count": unpaid.len(), "total": sum(&unpaid), "list": unpaid_sorted.iter().take(15).collect::<Vec<_>>() },
        "lateInvoices": { "count": late.len(), "total": round2(late.iter().filter_map(|i| i["total"].as_f64()).sum()) },
        "draftInvoices": { "count": drafts.len(), "list": drafts.iter().take(10).collect::<Vec<_>>() },
        "quotesAwaitingAnswer": { "count": pending_quotes.len(), "total": sum(&pending_quotes), "list": pending_quotes.iter().take(10).collect::<Vec<_>>() },
        "draftQuotes": draft_quotes,
        "remindersNext30Days": reminders,
        "openTasks": tasks,
        "receivedEmailsLast14Days": emails,
        "fiscal": {
            "year": fiscal["year"],
            "revenueThisYear": fiscal["revenue"],
            "estimatedContributions": fiscal["estimatedContributions"],
            "thresholds": fiscal["thresholds"],
            "declarationFrequency": fiscal["declarationFrequency"],
            "nextDeclaration": next_declaration,
        },
        "contactsByStatus": by_status,
    }))
}

// ── SQL en lecture seule ────────────────────────────────────────────────────

fn query_database(state: &AppState, input: &Value) -> R<Output> {
    let sql = req_str(input, "sql")?;
    let sql = sql.trim().trim_end_matches(';').trim();
    let head = sql.split_whitespace().next().unwrap_or("").to_uppercase();
    if head != "SELECT" && head != "WITH" {
        return Err("Seules les requêtes SELECT (ou WITH … SELECT) sont autorisées.".into());
    }
    let words: Vec<String> = sql.split(|c: char| !(c.is_alphanumeric() || c == '_')).map(|w| w.to_lowercase()).collect();
    if let Some(t) = HIDDEN_TABLES.iter().find(|t| words.iter().any(|w| w == *t)) {
        return Err(format!("La table « {t} » n'est pas accessible."));
    }
    if words.iter().any(|w| w == "sqlite_master" || w == "pragma" || w == "attach") {
        return Err("Requête non autorisée.".into());
    }
    // Connexion séparée, ouverte en lecture seule : aucune écriture possible.
    let conn = Connection::open_with_flags(state.dir.join("crm.db"), OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).s()?;
    conn.busy_timeout(std::time::Duration::from_secs(5)).s()?;
    let mut stmt = conn.prepare(sql).map_err(|e| format!("SQL invalide : {e}"))?;
    if !stmt.readonly() {
        return Err("Requête non autorisée (lecture seule).".into());
    }
    let mut result = Vec::new();
    let mut truncated = false;
    let mut rs = stmt.query([]).map_err(|e| format!("SQL : {e}"))?;
    while let Some(r) = rs.next().map_err(|e| format!("SQL : {e}"))? {
        if result.len() == 200 {
            truncated = true;
            break;
        }
        let mut obj = row_to_obj(r).s()?;
        for v in obj.values_mut() {
            if let Value::String(s) = v {
                if s.chars().count() > 1500 {
                    *v = Value::String(truncate(s, 1500));
                }
            }
        }
        result.push(Value::Object(obj));
    }
    out(json!({ "rowCount": result.len(), "truncated": truncated, "rows": result }))
}

// ── Widgets ─────────────────────────────────────────────────────────────────

fn safe_href(v: &Value) -> Value {
    match v.as_str() {
        Some(h) if h.starts_with("/dashboard") => json!(h),
        _ => Value::Null,
    }
}

fn tone(v: &Value) -> Value {
    match v.as_str() {
        Some(t @ ("good" | "warn" | "bad")) => json!(t),
        _ => json!("neutral"),
    }
}

fn text(v: &Value, max: usize) -> Value {
    match v {
        Value::String(s) => json!(truncate(s, max)),
        Value::Number(n) => json!(n.to_string()),
        _ => Value::Null,
    }
}

fn widget(conn: &Connection, uid: &str, input: &Value) -> R<Value> {
    let kind = req_str(input, "type")?;
    let title = text(&input["title"], 120);
    let items = input["items"].as_array().cloned().unwrap_or_default();
    match kind.as_str() {
        "invoice" => {
            let key = opt_str(input, "invoice").ok_or("Paramètre manquant : invoice")?;
            let mut inv = invoice_detail(conn, uid, &key)?;
            inv["issuer"] = row(conn, "SELECT name FROM company_settings WHERE userId = ?", [uid])?.map(|c| c["name"].clone()).unwrap_or(Value::Null);
            Ok(json!({ "type": "invoice", "title": title, "invoice": inv }))
        }
        "quote" => {
            let key = opt_str(input, "quote").ok_or("Paramètre manquant : quote")?;
            Ok(json!({ "type": "quote", "title": title, "quote": quote_detail(conn, uid, &key)? }))
        }
        "contact" => {
            let id = req_str(input, "contact_id")?;
            let c = row(conn, "SELECT * FROM contact WHERE id = ? AND userId = ?", [&id, uid])?.ok_or_else(|| format!("Contact introuvable : {id}"))?;
            let invoices: Vec<Value> = load_invoices(conn, uid)?.iter().filter(|i| get_str(i, "contactId").as_deref() == Some(id.as_str())).map(invoice_summary).collect();
            let paid: f64 = invoices.iter().filter(|i| i["status"] == "PAID").filter_map(|i| i["total"].as_f64()).sum();
            let due: f64 = invoices.iter().filter(|i| i["unpaid"] == true).filter_map(|i| i["total"].as_f64()).sum();
            let quotes = rows(conn, "SELECT COUNT(*) AS n FROM quote WHERE contactId = ?", [&id])?.first().map(|r| get_f64(r, "n")).unwrap_or(0.0);
            Ok(json!({
                "type": "contact",
                "title": title,
                "contact": {
                    "id": id, "name": contact_name(&c), "type": c["type"], "status": c["status"],
                    "email": c["email"], "phone": c["phone"], "company": c["company"], "address": c["address"],
                    "invoiceCount": invoices.len(), "paidTotal": round2(paid), "dueTotal": round2(due), "quoteCount": quotes,
                    "href": contact_href(&id),
                },
            }))
        }
        "stats" => {
            if items.is_empty() {
                return Err("stats : items requis".into());
            }
            let items: Vec<Value> = items.iter().take(8).map(|i| json!({ "label": text(&i["label"], 60), "value": text(&i["value"], 40), "hint": text(&i["hint"], 120), "tone": tone(&i["tone"]) })).collect();
            Ok(json!({ "type": "stats", "title": title, "items": items }))
        }
        "list" => {
            if items.is_empty() {
                return Err("list : items requis".into());
            }
            let items: Vec<Value> = items
                .iter()
                .take(30)
                .map(|i| json!({ "title": text(&i["title"], 160), "subtitle": text(&i["subtitle"], 200), "date": text(&i["date"], 40), "href": safe_href(&i["href"]), "tone": tone(&i["tone"]) }))
                .collect();
            Ok(json!({ "type": "list", "title": title, "items": items }))
        }
        "table" => {
            let columns: Vec<Value> = input["columns"].as_array().cloned().unwrap_or_default().iter().take(8).map(|c| text(c, 60)).collect();
            if columns.is_empty() {
                return Err("table : columns requis".into());
            }
            let rows_in = input["rows"].as_array().cloned().unwrap_or_default();
            let rows_out: Vec<Value> = rows_in
                .iter()
                .take(50)
                .map(|r| Value::Array(r.as_array().cloned().unwrap_or_default().iter().take(columns.len()).map(|c| text(c, 200)).collect()))
                .collect();
            let hrefs: Vec<Value> = input["hrefs"].as_array().cloned().unwrap_or_default().iter().take(50).map(safe_href).collect();
            Ok(json!({ "type": "table", "title": title, "columns": columns, "rows": rows_out, "hrefs": hrefs }))
        }
        "chart" => {
            let series: Vec<Value> = input["series"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .iter()
                .take(24)
                .filter_map(|s| Some(json!({ "label": text(&s["label"], 30), "value": s["value"].as_f64()? })))
                .collect();
            if series.is_empty() {
                return Err("chart : series requis (label + value numérique)".into());
            }
            Ok(json!({ "type": "chart", "title": title, "series": series, "unit": text(&input["unit"], 10) }))
        }
        other => Err(format!("Type de widget inconnu : {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn html_to_text_strips_tags_and_styles() {
        let t = html_to_text("<html><style>p{color:red}</style><p>Bonjour&nbsp;Jean,</p><p>Merci &amp; à bientôt</p></html>");
        assert_eq!(t, "Bonjour Jean,\n\nMerci & à bientôt");
    }

    #[test]
    fn fold_ignores_accents_and_case() {
        assert!(contains_ci("Société Générale", "societe"));
    }

    #[test]
    fn thresholds_from_shared_rules() {
        assert_eq!(crate::urssaf::thresholds(2026, "SERVICES").0.plafond, 83_600.0);
        assert_eq!(crate::urssaf::thresholds(2024, "SALES").0.tva, 91_900.0);
        assert!(!crate::urssaf::thresholds(2030, "SERVICES").1);
    }

    /// Tous les outils s'exécutent sur une petite base de test.
    #[test]
    fn tools_run_on_sample_db() {
        let dir = std::env::temp_dir().join(format!("crm-assistant-test-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let conn = open(&dir.join("crm.db")).unwrap();
        let uid = user_id(&conn).unwrap();
        let ts = now();
        exec(&conn, "INSERT INTO contact (id, type, firstName, lastName, company, email, status, userId, createdAt, updatedAt) VALUES ('c1','COMPANY','Jean','Dupont','Société Dupont','jean@dupont.fr','CLIENT',?1,?2,?2)", [&uid, &ts]).unwrap();
        exec(&conn, "INSERT INTO invoice (id, number, status, issuedAt, dueDate, contactId, userId, createdAt, updatedAt) VALUES ('i1','FAC-DUPONT-001','SENT','2026-11-01T00:00:00.000Z','2026-12-01T00:00:00.000Z','c1',?1,?2,?2)", [&uid, &ts]).unwrap();
        exec(&conn, "INSERT INTO invoice (id, number, status, issuedAt, paidAt, contactId, userId, createdAt, updatedAt) VALUES ('i2','FAC-DUPONT-002','PAID','2026-10-01T00:00:00.000Z',?2,'c1',?1,?2,?2)", [&uid, &ts]).unwrap();
        exec(&conn, "INSERT INTO invoice_line (id, label, unitPrice, quantity, invoiceId, createdAt) VALUES ('l1','Site web',1200,1,'i1',?1), ('l2','Maintenance',150,2,'i2',?1)", [&ts]).unwrap();
        exec(&conn, "INSERT INTO quote (id, number, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES ('q1','DEV-DUPONT-001','SENT','2026-11-20T00:00:00.000Z','c1',?1,?2,?2)", [&uid, &ts]).unwrap();
        exec(&conn, "INSERT INTO received_email (id, messageId, fromName, fromEmail, \"to\", subject, html, receivedAt, contactId, userId, createdAt) VALUES ('e1','m1','Jean','jean@dupont.fr','moi@x.fr','Relance','<p>Bonjour</p>',?2,'c1',?1,?2)", [&uid, &ts]).unwrap();
        // Recettes hors CRM 2024 en BNC : 21,1 % avant juillet, 23,1 % après.
        exec(&conn, "INSERT INTO fiscal_settings (id, declarationFrequency, cotisationRate, activityType, userId, createdAt, updatedAt) VALUES ('f1','QUARTERLY',21.2,'LIBERAL',?1,?2,?2)", [&uid, &ts]).unwrap();
        exec(&conn, "INSERT INTO external_receipt (id, paidAt, label, amount, userId, createdAt, updatedAt) VALUES ('x1','2024-03-10','Prestation',700,?1,?2,?2), ('x2','2024-07-16','Prestation',350,?1,?2,?2)", [&uid, &ts]).unwrap();
        exec(&conn, "INSERT INTO urssaf_declaration (id, frequency, year, period, declaredAt, revenue, amount, userId, createdAt, updatedAt) VALUES ('u1','QUARTERLY',2024,3,'2024-10-05',350,82,?1,?2,?2)", [&uid, &ts]).unwrap();
        let state = AppState { db: std::sync::Mutex::new(conn), dir: dir.clone(), inbox_lock: std::sync::Mutex::new(()) };

        let parse = |name: &str, input: Value| -> Value { serde_json::from_str(&run(&state, name, &input).unwrap().text).unwrap() };
        let o = parse("crm_overview", json!({}));
        assert_eq!(o["unpaidInvoices"]["total"], 1200.0);
        assert_eq!(o["quotesAwaitingAnswer"]["count"], 1);
        assert_eq!(parse("search_contacts", json!({ "query": "societe dupont" }))["count"], 1);
        assert_eq!(parse("get_contact", json!({ "contact_id": "c1" }))["invoices"].as_array().unwrap().len(), 2);
        assert_eq!(parse("list_invoices", json!({ "status": "UNPAID" }))["sumOfTotals"], 1200.0);
        assert_eq!(parse("get_invoice", json!({ "invoice": "fac-dupont-002" }))["total"], 300.0);
        assert_eq!(parse("get_quote", json!({ "quote": "q1" }))["number"], "DEV-DUPONT-001");
        assert_eq!(parse("list_quotes", json!({}))["count"], 1);
        assert_eq!(parse("list_emails", json!({ "direction": "received" }))["count"], 1);
        assert_eq!(parse("get_email", json!({ "email_id": "e1", "direction": "received" }))["text"], "Bonjour");
        let year = Local::now().year();
        assert_eq!(parse("fiscal_summary", json!({ "year": year }))["revenue"], 300.0);
        let f2024 = parse("fiscal_summary", json!({ "year": 2024 }));
        assert_eq!(f2024["revenue"], 1050.0);
        // T1 : 147,70 → 148 + CFP 1,40 → 1 ; T3 : 80,85 → 81 + CFP 0,70 → 1.
        assert_eq!(f2024["declarationPeriods"][0]["estimatedContributions"], 149.0);
        assert_eq!(f2024["declarationPeriods"][2]["estimatedContributions"], 82.0);
        assert_eq!(f2024["estimatedContributions"], 231.0);
        // T3 marqué comme déclaré ; T1 non marqué, mais antérieur au suivi : pas en retard.
        assert_eq!(f2024["declarationPeriods"][2]["declared"]["revenue"], 350.0);
        assert!(f2024["declarationPeriods"][0]["declared"].is_null());
        assert_eq!(f2024["declarationPeriods"][0]["late"], false);
        assert_eq!(f2024["cotisationRates"].as_array().unwrap().len(), 2);
        assert_eq!(parse("query_database", json!({ "sql": "SELECT COUNT(*) AS n FROM invoice" }))["rows"][0]["n"], 2);
        assert!(run(&state, "query_database", &json!({ "sql": "DELETE FROM invoice" })).is_err());
        assert!(run(&state, "query_database", &json!({ "sql": "SELECT * FROM account" })).is_err());
        assert!(run(&state, "query_database", &json!({ "sql": "WITH x AS (SELECT 1) DELETE FROM invoice" })).is_err());
        let w = run(&state, "show_widget", &json!({ "type": "invoice", "invoice": "FAC-DUPONT-001" })).unwrap().widget.unwrap();
        assert_eq!(w["invoice"]["lines"][0]["label"], "Site web");
        let w = run(&state, "show_widget", &json!({ "type": "list", "items": [{ "title": "x", "href": "https://evil" }] })).unwrap().widget.unwrap();
        assert!(w["items"][0]["href"].is_null());
        drop(state);
        let _ = std::fs::remove_dir_all(dir);
    }
}
