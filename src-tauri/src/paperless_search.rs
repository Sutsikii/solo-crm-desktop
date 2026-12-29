//! Recherche dans Paperless-ngx depuis Solo CRM : onglet « Paperless » (avec
//! envoi de fichiers), et outils de l'assistant (recherche plein texte, lecture d'un document, widget
//! qui montre les PDF trouvés).
//!
//! Tout passe par l'API REST de Paperless avec le jeton des Paramètres, en
//! lecture seule. Paperless ne renvoie que des ids pour les correspondants,
//! types et étiquettes : leurs noms sont chargés une fois puis gardés deux
//! minutes (`Facets`).

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::ipc::Response;

use crate::db::*;
use crate::paperless::{as_id, configured, http_error, Api, TaskState};

/// Résultats par page dans l'onglet.
const PAGE_SIZE: usize = 24;
/// Durée de vie des noms (correspondants, types, étiquettes).
const FACETS_TTL: Duration = Duration::from_secs(120);
/// Texte d'un document rendu à l'assistant, au plus.
const CONTENT_MAX: usize = 15_000;
/// Fichier envoyé depuis l'onglet, au plus (Mo).
const UPLOAD_MAX_MB: usize = 200;

fn api() -> R<Api> {
    let (url, token) = configured().ok_or("Paperless n'est pas configuré (Paramètres > Paperless)")?;
    Api::new(&url, &token)
}

// ── Noms des correspondants, types et étiquettes ────────────────────────────

#[derive(Clone, Default)]
struct Facet {
    id: i64,
    name: String,
    count: i64,
    color: Option<String>,
}

#[derive(Clone, Default)]
struct Facets {
    correspondents: Vec<Facet>,
    types: Vec<Facet>,
    tags: Vec<Facet>,
}

impl Facets {
    fn name(list: &[Facet], id: i64) -> Option<&Facet> {
        list.iter().find(|f| f.id == id)
    }
}

static FACETS: Mutex<Option<(String, Instant, Facets)>> = Mutex::new(None);

/// Toutes les pages d'une liste Paperless (correspondants, types, étiquettes).
fn list_all(api: &Api, endpoint: &str) -> R<Vec<Facet>> {
    let mut out = Vec::new();
    let mut page = 1;
    loop {
        let body = api.json(api.http.get(api.url(&format!("{endpoint}/"))).query(&[("page_size", "500"), ("page", &page.to_string())]))?;
        for o in body["results"].as_array().cloned().unwrap_or_default() {
            if let Some(id) = as_id(&o["id"]) {
                out.push(Facet {
                    id,
                    name: o["name"].as_str().unwrap_or_default().to_string(),
                    count: o["document_count"].as_i64().unwrap_or(0),
                    color: o["color"].as_str().map(String::from),
                });
            }
        }
        if body["next"].is_null() || page >= 40 {
            break;
        }
        page += 1;
    }
    out.sort_by_key(|f| fold(&f.name));
    Ok(out)
}

fn facets(api: &Api, refresh: bool) -> R<Facets> {
    {
        let cache = FACETS.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((base, at, f)) = cache.as_ref() {
            if !refresh && *base == api.base && at.elapsed() < FACETS_TTL {
                return Ok(f.clone());
            }
        }
    }
    let f = Facets { correspondents: list_all(api, "correspondents")?, types: list_all(api, "document_types")?, tags: list_all(api, "tags")? };
    *FACETS.lock().unwrap_or_else(|e| e.into_inner()) = Some((api.base.clone(), Instant::now(), f.clone()));
    Ok(f)
}

/// Noms à jour pour ces documents : recharge une fois si un id est inconnu
/// (correspondant ou étiquette créé depuis le dernier chargement).
fn facets_for(api: &Api, docs: &[Value]) -> R<Facets> {
    let f = facets(api, false)?;
    let missing = docs.iter().any(|d| {
        as_id(&d["correspondent"]).is_some_and(|id| Facets::name(&f.correspondents, id).is_none())
            || as_id(&d["document_type"]).is_some_and(|id| Facets::name(&f.types, id).is_none())
            || d["tags"].as_array().is_some_and(|t| t.iter().filter_map(as_id).any(|id| Facets::name(&f.tags, id).is_none()))
    });
    if missing {
        facets(api, true)
    } else {
        Ok(f)
    }
}

// ── Texte ───────────────────────────────────────────────────────────────────

fn fold(s: &str) -> String {
    s.chars()
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            'à' | 'â' | 'ä' | 'á' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'î' | 'ï' | 'í' => 'i',
            'ô' | 'ö' | 'ó' => 'o',
            'ù' | 'û' | 'ü' | 'ú' => 'u',
            'ç' => 'c',
            other => other,
        })
        .collect()
}

fn decode_entities(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&#x27;", "'").replace("&nbsp;", " ").replace("&amp;", "&")
}

/// Extrait surligné par Paperless (`… <b>mot</b> …` en 3.x,
/// `<span class="match">mot</span>` en 2.x)
/// découpé en morceaux `{ text, match }` : l'interface n'injecte jamais de HTML.
pub fn highlight_segments(html: &str) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut push = |text: &str, hit: bool| {
        let text = decode_entities(text);
        if text.is_empty() {
            return;
        }
        match out.last_mut() {
            Some(last) if last["match"] == hit => {
                let joined = format!("{}{}", last["text"].as_str().unwrap_or_default(), text);
                last["text"] = json!(joined);
            }
            _ => out.push(json!({ "text": text, "match": hit })),
        }
    };
    let mut rest = html;
    let mut hit = false;
    while let Some(start) = rest.find('<') {
        push(&rest[..start], hit);
        let Some(end) = rest[start..].find('>') else {
            rest = &rest[start + 1..];
            continue;
        };
        let tag = rest[start + 1..start + end].trim().to_lowercase();
        let name = tag.split_whitespace().next().unwrap_or_default();
        match name {
            // Paperless 3.x : <b>mot</b> ; 2.x : <span class="match">mot</span>.
            "b" | "strong" | "mark" => hit = true,
            "span" if tag.contains("match") => hit = true,
            "/b" | "/strong" | "/mark" | "/span" => hit = false,
            _ => {}
        }
        rest = &rest[start + end + 1..];
    }
    push(rest, hit);
    // Espaces multiples (retours à la ligne de l'OCR) ramenés à un seul.
    for seg in out.iter_mut() {
        let t = seg["text"].as_str().unwrap_or_default().split_whitespace().collect::<Vec<_>>().join(" ");
        let lead = seg["text"].as_str().is_some_and(|s| s.starts_with(char::is_whitespace));
        let trail = seg["text"].as_str().is_some_and(|s| s.ends_with(char::is_whitespace));
        seg["text"] = json!(format!("{}{}{}", if lead { " " } else { "" }, t, if trail && !t.is_empty() { " " } else { "" }));
    }
    out
}

fn plain(segments: &[Value]) -> String {
    segments.iter().filter_map(|s| s["text"].as_str()).collect::<String>().trim().to_string()
}

fn excerpt(content: &str, max: usize) -> String {
    let flat = content.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        flat
    } else {
        format!("{}…", flat.chars().take(max).collect::<String>())
    }
}

// ── Documents ───────────────────────────────────────────────────────────────

/// Document Paperless → forme renvoyée à l'interface et à l'assistant.
fn document(api: &Api, f: &Facets, d: &Value) -> Value {
    let id = as_id(&d["id"]).unwrap_or_default();
    let name = |list: &[Facet], v: &Value| as_id(v).and_then(|id| Facets::name(list, id)).map(|f| f.name.clone());
    let tags: Vec<Value> = d["tags"]
        .as_array()
        .map(|t| t.iter().filter_map(as_id).filter_map(|id| Facets::name(&f.tags, id)).map(|t| json!({ "name": t.name, "color": t.color })).collect())
        .unwrap_or_default();
    let hit = &d["__search_hit__"];
    let mut segments = hit["highlights"].as_str().map(highlight_segments).unwrap_or_default();
    if segments.is_empty() {
        if let Some(c) = d["content"].as_str().filter(|c| !c.trim().is_empty()) {
            segments = vec![json!({ "text": excerpt(c, 240), "match": false })];
        }
    }
    let created = d["created_date"].as_str().or_else(|| d["created"].as_str()).map(|s| s.chars().take(10).collect::<String>());
    json!({
        "id": id,
        "title": d["title"],
        "correspondent": name(&f.correspondents, &d["correspondent"]),
        "documentType": name(&f.types, &d["document_type"]),
        "tags": tags,
        "created": created,
        "pageCount": d["page_count"],
        "fileName": d["original_file_name"],
        "mimeType": d["mime_type"],
        "asn": d["archive_serial_number"],
        "excerpt": segments,
        "score": hit["score"],
        "webUrl": format!("{}/documents/{id}/details", api.base),
    })
}

#[derive(Default)]
pub struct Query {
    pub text: Option<String>,
    pub correspondent: Option<i64>,
    pub document_type: Option<i64>,
    pub tag: Option<i64>,
    pub from: Option<String>,
    pub to: Option<String>,
    pub page: usize,
    pub page_size: usize,
}

fn search(api: &Api, q: &Query) -> R<Value> {
    let page = q.page.max(1);
    let size = q.page_size.clamp(1, 100);
    let mut params: Vec<(&str, String)> = vec![("page", page.to_string()), ("page_size", size.to_string()), ("truncate_content", "true".into())];
    match q.text.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
        // Plein texte (titre, contenu OCR, notes…) trié par pertinence.
        Some(t) => params.push(("query", t.to_string())),
        None => params.push(("ordering", "-created".into())),
    }
    if let Some(id) = q.correspondent {
        params.push(("correspondent__id", id.to_string()));
    }
    if let Some(id) = q.document_type {
        params.push(("document_type__id", id.to_string()));
    }
    if let Some(id) = q.tag {
        params.push(("tags__id__all", id.to_string()));
    }
    if let Some(d) = &q.from {
        params.push(("created__date__gte", d.clone()));
    }
    if let Some(d) = &q.to {
        params.push(("created__date__lte", d.clone()));
    }
    let body = api.json(api.http.get(api.url("documents/")).query(&params))?;
    let list = body["results"].as_array().cloned().unwrap_or_default();
    let f = facets_for(api, &list)?;
    let results: Vec<Value> = list.iter().map(|d| document(api, &f, d)).collect();
    Ok(json!({ "count": body["count"], "page": page, "pageSize": size, "hasMore": !body["next"].is_null(), "results": results }))
}

/// Documents par id, dans l'ordre demandé (widget de l'assistant).
fn by_ids(api: &Api, ids: &[i64]) -> R<Vec<Value>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let joined = ids.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
    let body = api.json(api.http.get(api.url("documents/")).query(&[("id__in", joined.as_str()), ("page_size", "100"), ("truncate_content", "true")]))?;
    let list = body["results"].as_array().cloned().unwrap_or_default();
    let f = facets_for(api, &list)?;
    Ok(ids.iter().filter_map(|id| list.iter().find(|d| as_id(&d["id"]) == Some(*id))).map(|d| document(api, &f, d)).collect())
}

fn bytes(api: &Api, path: &str) -> R<Vec<u8>> {
    let res = api.send(api.http.get(api.url(path)))?;
    if res.status().as_u16() == 404 {
        return Err("Document introuvable dans Paperless (supprimé ?)".into());
    }
    if !res.status().is_success() {
        return Err(http_error(res));
    }
    res.bytes().map(|b| b.to_vec()).map_err(|e| format!("Paperless : {e}"))
}

// ── Commandes de l'onglet ───────────────────────────────────────────────────

/// Paperless configuré : l'onglet apparaît dans la barre latérale.
#[tauri::command]
pub fn paperless_enabled() -> bool {
    configured().is_some()
}

fn facet_json(list: &[Facet]) -> Vec<Value> {
    list.iter().map(|f| json!({ "id": f.id, "name": f.name, "count": f.count, "color": f.color })).collect()
}

/// Filtres de l'onglet : correspondants, types et étiquettes de Paperless.
#[tauri::command(async)]
pub fn paperless_facets() -> R<Value> {
    let api = api()?;
    let f = facets(&api, true)?;
    Ok(json!({
        "correspondents": facet_json(&f.correspondents),
        "documentTypes": facet_json(&f.types),
        "tags": facet_json(&f.tags),
        "webUrl": api.base,
    }))
}

#[allow(clippy::too_many_arguments)]
#[tauri::command(async)]
pub fn paperless_search(
    query: Option<String>,
    correspondent: Option<i64>,
    document_type: Option<i64>,
    tag: Option<i64>,
    from: Option<String>,
    to: Option<String>,
    page: Option<usize>,
) -> R<Value> {
    let api = api()?;
    search(&api, &Query { text: query, correspondent, document_type, tag, from, to, page: page.unwrap_or(1), page_size: PAGE_SIZE })
}

/// Vignette (WebP ou PNG selon la version de Paperless).
#[tauri::command(async)]
pub fn paperless_thumbnail(id: i64) -> R<Response> {
    Ok(Response::new(bytes(&api()?, &format!("documents/{id}/thumb/"))?))
}

/// Fichier à afficher : la version archivée (PDF/A avec texte) quand elle
/// existe, sinon l'original. `original` = toujours l'original (téléchargement).
#[tauri::command(async)]
pub fn paperless_file(id: i64, original: Option<bool>) -> R<Response> {
    let path = if original.unwrap_or(false) { format!("documents/{id}/download/?original=true") } else { format!("documents/{id}/preview/") };
    Ok(Response::new(bytes(&api()?, &path)?))
}

// ── Envoi depuis l'onglet ───────────────────────────────────────────────────

/// Type du fichier d'après son extension (Paperless le vérifie de son côté).
fn mime_of(name: &str) -> &'static str {
    match name.rsplit_once('.').map(|(_, e)| e.to_lowercase()).as_deref() {
        Some("pdf") => "application/pdf",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("tif" | "tiff") => "image/tiff",
        Some("txt") => "text/plain",
        Some("eml") => "message/rfc822",
        Some("docx") => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        Some("xlsx") => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        Some("odt") => "application/vnd.oasis.opendocument.text",
        _ => "application/octet-stream",
    }
}

/// Classement choisi dans l'onglet (en-têtes x-…, encodés côté interface).
#[derive(Default, Debug, PartialEq)]
pub struct Upload {
    pub file_name: String,
    pub title: Option<String>,
    pub correspondent: Option<i64>,
    pub document_type: Option<i64>,
    pub tags: Vec<i64>,
    pub created: Option<String>,
}

impl Upload {
    pub fn from_headers(get: impl Fn(&str) -> Option<String>) -> R<Upload> {
        let file_name = get("x-file-name").map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).ok_or("Nom du fichier manquant")?;
        let id = |k: &str| get(k).and_then(|v| v.trim().parse::<i64>().ok());
        let created = get("x-created").filter(|d| chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok());
        Ok(Upload {
            file_name,
            title: get("x-title").map(|t| t.trim().to_string()).filter(|t| !t.is_empty()),
            correspondent: id("x-correspondent"),
            document_type: id("x-document-type"),
            tags: get("x-tags").map(|t| t.split(',').filter_map(|x| x.trim().parse().ok()).collect()).unwrap_or_default(),
            created,
        })
    }
}

fn upload(api: &Api, bytes: Vec<u8>, u: &Upload) -> R<String> {
    if bytes.is_empty() {
        return Err(format!("{} : fichier vide", u.file_name));
    }
    if bytes.len() > UPLOAD_MAX_MB * 1024 * 1024 {
        return Err(format!("{} dépasse {UPLOAD_MAX_MB} Mo", u.file_name));
    }
    let part = reqwest::blocking::multipart::Part::bytes(bytes).file_name(u.file_name.clone()).mime_str(mime_of(&u.file_name)).s()?;
    let mut form = reqwest::blocking::multipart::Form::new().part("document", part);
    if let Some(t) = &u.title {
        form = form.text("title", t.clone());
    }
    if let Some(id) = u.correspondent {
        form = form.text("correspondent", id.to_string());
    }
    if let Some(id) = u.document_type {
        form = form.text("document_type", id.to_string());
    }
    if let Some(d) = &u.created {
        form = form.text("created", d.clone());
    }
    for t in &u.tags {
        form = form.text("tags", t.to_string());
    }
    let res = api.send(api.http.post(api.url("documents/post_document/")).multipart(form))?;
    if res.status().as_u16() == 400 {
        // Ex. type de fichier non pris en charge : Paperless explique pourquoi.
        let body: Value = res.json().unwrap_or(Value::Null);
        let why = body["document"][0].as_str().or_else(|| body["non_field_errors"][0].as_str()).map(String::from).unwrap_or_else(|| body.to_string());
        let why = if why.contains("not supported") { "type de fichier non pris en charge".to_string() } else { why };
        return Err(format!("{} refusé par Paperless : {why}", u.file_name));
    }
    if !res.status().is_success() {
        return Err(http_error(res));
    }
    let body: Value = res.json().map_err(|e| format!("Paperless : réponse illisible ({e})"))?;
    body.as_str()
        .map(String::from)
        .or_else(|| body["task_id"].as_str().map(String::from))
        .ok_or_else(|| format!("Paperless : id de tâche absent ({body})"))
}

/// Envoie un fichier déposé dans l'onglet (corps = le fichier, classement
/// dans les en-têtes). Renvoie l'id de la tâche de traitement Paperless.
#[tauri::command(async)]
pub fn paperless_upload(request: tauri::ipc::Request<'_>) -> R<String> {
    let headers = request.headers();
    let u = Upload::from_headers(|k| headers.get(k).and_then(|v| v.to_str().ok()).map(crate::specs::percent_decode))?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Fichier manquant".into());
    };
    upload(&api()?, bytes.clone(), &u)
}

/// Un document par son id (ouvrir un fichier qu'on vient d'envoyer).
#[tauri::command(async)]
pub fn paperless_document(id: i64) -> R<Value> {
    by_ids(&api()?, &[id])?.into_iter().next().ok_or_else(|| "Document introuvable dans Paperless".into())
}

/// Document synchronisé par Solo CRM (facture, avoir, devis) : son numéro.
fn managed_by_app(conn: &rusqlite::Connection, id: i64) -> R<Option<String>> {
    use rusqlite::OptionalExtension;
    conn.query_row("SELECT number FROM paperless_sync WHERE paperlessId = ?1 AND kind != 'STALE'", [id], |r| r.get::<_, Option<String>>(0))
        .optional()
        .s()
        .map(|n| n.map(|n| n.unwrap_or_default()))
}

/// Supprime un document de Paperless (il part dans la corbeille de Paperless).
/// Refusé pour une facture, un avoir ou un devis tenu par la synchro : il
/// serait de toute façon renvoyé tant qu'il existe dans Solo CRM.
#[tauri::command(async)]
pub fn paperless_delete(state: tauri::State<'_, AppState>, id: i64) -> R<()> {
    if let Some(number) = managed_by_app(&*lock(&state)?, id)? {
        return Err(format!(
            "{number} est synchronisé par Solo CRM : il reste dans Paperless tant qu'il existe dans l'application (supprimez-le d'abord dans Solo CRM si c'est possible)."
        ));
    }
    api()?.delete(id)?;
    // Recherche suivante : noms et nombres de documents à jour.
    *FACETS.lock().unwrap_or_else(|e| e.into_inner()) = None;
    Ok(())
}

/// Où en est le traitement (OCR, classement) d'un fichier envoyé.
#[tauri::command(async)]
pub fn paperless_task_status(task_id: String) -> R<Value> {
    Ok(match api()?.task(&task_id)? {
        TaskState::Pending => json!({ "status": "pending" }),
        TaskState::Done(id) => json!({ "status": "done", "documentId": id }),
        TaskState::Failed(e) => json!({ "status": "failed", "error": e }),
    })
}

// ── Outils de l'assistant ───────────────────────────────────────────────────

/// Id du correspondant, type ou étiquette nommé (sans accents ni casse ;
/// nom exact d'abord, sinon le seul qui contient le texte).
fn resolve(list: &[Facet], wanted: &str, what: &str) -> R<i64> {
    let w = fold(wanted.trim());
    if let Some(f) = list.iter().find(|f| fold(&f.name) == w) {
        return Ok(f.id);
    }
    let near: Vec<&Facet> = list.iter().filter(|f| fold(&f.name).contains(&w)).collect();
    match near.as_slice() {
        [one] => Ok(one.id),
        [] => Err(format!("Aucun {what} « {wanted} » dans Paperless")),
        many => Err(format!(
            "Plusieurs {what}s correspondent à « {wanted} » : {}",
            many.iter().take(10).map(|f| f.name.as_str()).collect::<Vec<_>>().join(", ")
        )),
    }
}

fn opt(input: &Value, key: &str) -> Option<String> {
    input[key].as_str().map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

/// Outil `paperless_search`.
pub fn tool_search(input: &Value) -> R<Value> {
    let api = api()?;
    let f = facets(&api, false)?;
    let pick = |key: &str, list: &[Facet], what: &str| -> R<Option<i64>> { opt(input, key).map(|n| resolve(list, &n, what)).transpose() };
    let q = Query {
        text: opt(input, "query"),
        correspondent: pick("correspondent", &f.correspondents, "correspondant")?,
        document_type: pick("document_type", &f.types, "type de document")?,
        tag: pick("tag", &f.tags, "étiquette")?,
        from: opt(input, "from"),
        to: opt(input, "to"),
        page: 1,
        page_size: input["limit"].as_u64().map(|n| n as usize).unwrap_or(10).clamp(1, 25),
    };
    let found = search(&api, &q)?;
    let results: Vec<Value> = found["results"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .map(|d| {
            let segs = d["excerpt"].as_array().cloned().unwrap_or_default();
            json!({
                "id": d["id"], "titre": d["title"], "correspondant": d["correspondent"], "type": d["documentType"],
                "date": d["created"], "étiquettes": d["tags"].as_array().map(|t| t.iter().map(|x| x["name"].clone()).collect::<Vec<_>>()),
                "pages": d["pageCount"], "extrait": plain(&segs),
            })
        })
        .collect();
    Ok(json!({ "total": found["count"], "résultats": results }))
}

/// Outil `paperless_get_document` : métadonnées, notes et texte (OCR) du document.
pub fn tool_document(input: &Value) -> R<Value> {
    let id = input["id"].as_i64().or_else(|| input["id"].as_str().and_then(|s| s.trim().parse().ok())).ok_or("Paramètre manquant : id (numéro du document Paperless)")?;
    let api = api()?;
    let d = api.json(api.http.get(api.url(&format!("documents/{id}/"))))?;
    let f = facets_for(&api, std::slice::from_ref(&d))?;
    let summary = document(&api, &f, &d);
    let content = d["content"].as_str().unwrap_or_default();
    let truncated = content.chars().count() > CONTENT_MAX;
    let notes: Vec<Value> = d["notes"].as_array().map(|n| n.iter().map(|x| x["note"].clone()).collect()).unwrap_or_default();
    Ok(json!({
        "id": id,
        "titre": summary["title"],
        "correspondant": summary["correspondent"],
        "type": summary["documentType"],
        "date": summary["created"],
        "étiquettes": summary["tags"].as_array().map(|t| t.iter().map(|x| x["name"].clone()).collect::<Vec<_>>()),
        "pages": summary["pageCount"],
        "fichier": summary["fileName"],
        "notes": notes,
        "contenu": content.chars().take(CONTENT_MAX).collect::<String>(),
        "contenuTronqué": truncated,
    }))
}

/// Widget `paperless` : documents à montrer (vignette, titre, ouverture du PDF).
pub fn widget(input: &Value, title: Value) -> R<Value> {
    let ids: Vec<i64> = input["documents"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter_map(|v| v.as_i64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok())))
        .take(12)
        .collect();
    if ids.is_empty() {
        return Err("paperless : documents requis (ids renvoyés par paperless_search)".into());
    }
    let docs = by_ids(&api()?, &ids)?;
    if docs.is_empty() {
        return Err("paperless : aucun de ces documents n'existe dans Paperless".into());
    }
    Ok(json!({ "type": "paperless", "title": title, "documents": docs }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn highlights_become_segments() {
        let segs = highlight_segments("Facture <span class=\"match\">EDF</span>  du\n12 &amp; <span class=\"match\">électricité</span>");
        assert_eq!(segs.len(), 4);
        assert_eq!(segs[0], json!({ "text": "Facture ", "match": false }));
        assert_eq!(segs[1], json!({ "text": "EDF", "match": true }));
        assert_eq!(segs[2]["text"], " du 12 & ");
        assert_eq!(segs[3], json!({ "text": "électricité", "match": true }));
        assert_eq!(plain(&segs), "Facture EDF du 12 & électricité");
        let v3 = highlight_segments("FACTURE <b>ELECTRICITE</b>\n\nEDF");
        assert_eq!(v3[1], json!({ "text": "ELECTRICITE", "match": true }));
        assert_eq!(v3[2]["text"], " EDF");
    }

    #[test]
    fn names_resolve_without_accents() {
        let list = vec![
            Facet { id: 1, name: "Électricité de France".into(), ..Default::default() },
            Facet { id: 2, name: "Orange".into(), ..Default::default() },
            Facet { id: 3, name: "Orange Business".into(), ..Default::default() },
        ];
        assert_eq!(resolve(&list, "electricite", "correspondant"), Ok(1));
        assert_eq!(resolve(&list, "orange", "correspondant"), Ok(2));
        assert!(resolve(&list, "bus", "correspondant").is_ok());
        assert!(resolve(&list, "Free", "correspondant").unwrap_err().contains("Aucun"));
        assert!(resolve(&list, "an", "correspondant").unwrap_err().contains("Plusieurs"));
    }

    #[test]
    fn synced_documents_are_protected() {
        let (_db, conn) = TestDb::new();
        let ts = now();
        exec(&conn, "INSERT INTO paperless_sync (kind, sourceId, number, fingerprint, paperlessId, updatedAt) VALUES ('INVOICE', 'i1', 'FAC-2026-0001', 'x', 7, ?1)", [&ts]).unwrap();
        exec(&conn, "INSERT INTO paperless_sync (kind, sourceId, number, paperlessId, updatedAt) VALUES ('STALE', 'i2', 'FAC-2026-0002', 8, ?1)", [&ts]).unwrap();
        assert_eq!(managed_by_app(&conn, 7).unwrap().as_deref(), Some("FAC-2026-0001"));
        assert_eq!(managed_by_app(&conn, 8).unwrap(), None);
        assert_eq!(managed_by_app(&conn, 9).unwrap(), None);
    }

    #[test]
    fn upload_headers() {
        let h = |k: &str| match k {
            "x-file-name" => Some("Contrat bail é.pdf".to_string()),
            "x-title" => Some("  ".to_string()),
            "x-correspondent" => Some("4".to_string()),
            "x-tags" => Some("1, 3,x".to_string()),
            "x-created" => Some("2026-02-30".to_string()),
            _ => None,
        };
        let u = Upload::from_headers(h).unwrap();
        assert_eq!(u, Upload { file_name: "Contrat bail é.pdf".into(), correspondent: Some(4), tags: vec![1, 3], ..Default::default() });
        assert!(Upload::from_headers(|_| None).is_err());
        assert_eq!(mime_of("scan.JPG"), "image/jpeg");
        assert_eq!(crate::specs::percent_decode("bail%20%C3%A9"), "bail é");
    }

    /// Contre un vrai Paperless contenant des documents :
    /// `PAPERLESS_URL=… PAPERLESS_TOKEN=… cargo test search_against_paperless -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn search_against_paperless() {
        let api = api().expect("PAPERLESS_URL et PAPERLESS_TOKEN");
        let all = search(&api, &Query { page: 1, page_size: 5, ..Default::default() }).unwrap();
        println!("{}", serde_json::to_string_pretty(&all["results"][0]).unwrap());
        assert!(all["count"].as_i64().unwrap() > 0);
        let first = &all["results"][0];
        assert!(first["title"].is_string() && first["webUrl"].as_str().unwrap().contains("/documents/"));
        let found = tool_search(&json!({ "query": "electricite" })).unwrap();
        println!("{}", serde_json::to_string_pretty(&found).unwrap());
        let id = found["résultats"][0]["id"].as_i64().expect("un résultat");
        let doc = tool_document(&json!({ "id": id })).unwrap();
        assert!(!doc["contenu"].as_str().unwrap().is_empty());
        let w = widget(&json!({ "documents": [id, 999_999] }), Value::Null).unwrap();
        assert_eq!(w["documents"].as_array().unwrap().len(), 1);
        let thumb = bytes(&api, &format!("documents/{id}/thumb/")).unwrap();
        assert!(thumb.len() > 100);
        let pdf = bytes(&api, &format!("documents/{id}/preview/")).unwrap();
        assert!(pdf.starts_with(b"%PDF"));
        let filtered = tool_search(&json!({ "correspondent": "edf" })).unwrap();
        assert!(filtered["total"].as_i64().unwrap() >= 1);
        let dated = tool_search(&json!({ "from": "2026-12-01", "to": "2026-12-31" })).unwrap();
        println!("décembre : {}", dated["total"]);
        let task = upload(&api, b"Bail commercial Atelier Dubois, loyer 850 EUR".to_vec(), &Upload { file_name: "bail.txt".into(), title: Some("Bail commercial".into()), tags: vec![], ..Default::default() }).unwrap();
        let mut state = api.task(&task).unwrap();
        for _ in 0..60 {
            if state != TaskState::Pending {
                break;
            }
            std::thread::sleep(std::time::Duration::from_secs(1));
            state = api.task(&task).unwrap();
        }
        println!("envoi : {state:?}");
        assert!(matches!(state, TaskState::Done(_)));
        let refused = upload(&api, b"MZ\x90\x00binaire".to_vec(), &Upload { file_name: "outil.exe".into(), ..Default::default() });
        assert!(refused.unwrap_err().contains("non pris en charge"));
        let id = match state { TaskState::Done(id) => id, _ => unreachable!() };
        api.delete(id).unwrap();
        assert!(by_ids(&api, &[id]).unwrap().is_empty());
    }
}
