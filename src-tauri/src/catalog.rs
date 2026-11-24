use crate::{
    commands,
    workspace::{Error, Workspace},
};
use serde_json::{json, Value};
use tauri::AppHandle;

fn hits(out: &mut Vec<Value>, owner: Value, body: &str, query: &str) {
    let mut end = 0;
    let (mut chars, mut utf16) = (0, 0);
    for (start, matched) in body.match_indices(query) {
        let gap = &body[end..start];
        chars += gap.chars().count();
        utf16 += gap.encode_utf16().count();
        end = start + matched.len();
        let before: String = body[..start]
            .chars()
            .rev()
            .take(32)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        let after: String = body[end..].chars().take(32).collect();
        let mut hit = owner.clone();
        hit["startChar"] = json!(chars);
        hit["startUtf16"] = json!(utf16);
        chars += matched.chars().count();
        utf16 += matched.encode_utf16().count();
        hit["endChar"] = json!(chars);
        hit["endUtf16"] = json!(utf16);
        hit["snippet"] = json!(format!("{before}{matched}{after}"));
        out.push(hit);
    }
}

pub(crate) fn search(
    w: &mut Workspace,
    query: &str,
    scope: Option<&str>,
) -> Result<Vec<Value>, Error> {
    if query.is_empty()
        || !matches!(
            scope,
            None | Some("article" | "source" | "highlight" | "idea" | "message")
        )
    {
        return Err(Error::Invalid("INVALID_ARGUMENT".into()));
    }
    let mut out = Vec::new();
    if scope.is_none() || scope == Some("article") {
        for a in w.list()? {
            hits(
                &mut out,
                json!({"kind":"article","articleId":a.id,"path":a.path}),
                &w.read_text(&a.path)?,
                query,
            );
        }
    }
    let tx = w.transaction()?;
    for (kind, owner, sql) in [
        (
            "source",
            "sourceId",
            "SELECT id,id,content FROM source ORDER BY id",
        ),
        (
            "highlight",
            "sourceId",
            "SELECT id,source,quote FROM highlight ORDER BY id",
        ),
        (
            "idea",
            "articleId",
            "SELECT id,article,text FROM idea ORDER BY id",
        ),
        (
            "message",
            "discussionId",
            "SELECT id,discussion,body FROM message ORDER BY id",
        ),
    ] {
        if scope.is_some_and(|s| s != kind) {
            continue;
        }
        let mut stmt = tx.prepare(sql)?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let mut identity = json!({"kind":kind,"id":row.get::<_,i64>(0)?});
            identity[owner] = json!(row.get::<_, i64>(1)?);
            hits(&mut out, identity, &row.get::<_, String>(2)?, query);
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn search_workspace(
    app: AppHandle,
    query: String,
    scope: Option<String>,
) -> Result<Vec<Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        commands::run(app, |w| search(w, &query, scope.as_deref()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[test]
fn literal_hits_after_astral_character() {
    let dir = tempfile::tempdir().unwrap();
    let mut w = Workspace::load(dir.path()).unwrap();
    let q = "中文%_['";
    w.create("稿.md", &format!("😀{q}{q}")).unwrap();
    let result = search(&mut w, q, None).unwrap();
    assert_eq!(result.len(), 2);
    assert_eq!(result[0]["startChar"], 1);
    assert_eq!(result[0]["startUtf16"], 2);
    assert_eq!(result[0]["endUtf16"], result[1]["startUtf16"]);
}

#[tauri::command]
pub fn list_all_sources(
    app: AppHandle,
    filter: Option<String>,
    sort: Option<String>,
) -> Result<Vec<Value>, String> {
    commands::run(app, |w| {
        let order = match sort.as_deref() {
            None | Some("time") => "s.created_ms DESC,s.id DESC",
            Some("origin") => "s.origin IS NULL,s.origin COLLATE NOCASE,s.id",
            _ => return Err(Error::Invalid("INVALID_ARGUMENT".into())),
        };
        let tx = w.transaction()?;
        let mut stmt = tx.prepare(&format!(
            "SELECT s.id,s.content,s.origin,s.created_ms,
            (SELECT count(*) FROM article_source WHERE source=s.id),
            (SELECT count(*) FROM highlight WHERE source=s.id)
            FROM source s WHERE instr(s.content,?1)>0 OR instr(s.origin,?1)>0 ORDER BY {order}"
        ))?;
        let rows = stmt.query_map([filter.unwrap_or_default()], |r| Ok(json!({
            "id":r.get::<_,i64>(0)?, "content":r.get::<_,String>(1)?, "origin":r.get::<_,Option<String>>(2)?,
            "createdMs":r.get::<_,Option<i64>>(3)?, "articleCount":r.get::<_,i64>(4)?, "highlightCount":r.get::<_,i64>(5)?
        })))?;
        Ok(rows.collect::<Result<_, _>>()?)
    })
}

fn link(w: &mut Workspace, article: i64, ids: &[i64]) -> Result<usize, Error> {
    let tx = w.transaction()?;
    if !tx
        .prepare("SELECT 1 FROM article WHERE id=?")?
        .exists([article])?
    {
        return Err(Error::Invalid("ARTICLE_NOT_FOUND".into()));
    }
    let mut added = 0;
    for id in ids {
        if !tx
            .prepare_cached("SELECT 1 FROM source WHERE id=?")?
            .exists([id])?
        {
            return Err(Error::Invalid("SOURCE_NOT_FOUND".into()));
        }
        added += tx.execute(
            "INSERT INTO article_source(article,source) VALUES(?,?) ON CONFLICT DO NOTHING",
            [article, *id],
        )?;
    }
    tx.commit()?;
    Ok(added)
}
#[tauri::command]
pub fn batch_link_sources(
    app: AppHandle,
    article_id: i64,
    source_ids: Vec<i64>,
) -> Result<usize, String> {
    commands::run(app, |w| link(w, article_id, &source_ids))
}
#[tauri::command]
pub fn source_highlights_all(app: AppHandle, source_id: i64) -> Result<Value, String> {
    commands::run(app, |w| {
        let tx = w.transaction()?;
        if !tx
            .prepare("SELECT 1 FROM source WHERE id=?")?
            .exists([source_id])?
        {
            return Err(Error::Invalid("SOURCE_NOT_FOUND".into()));
        }
        let mut articles =
            tx.prepare("SELECT article FROM article_source WHERE source=? ORDER BY article")?;
        let ids = articles
            .query_map([source_id], |r| r.get::<_, i64>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        let mut highlights=tx.prepare("SELECT id,start_utf16,end_utf16,quote FROM highlight WHERE source=? ORDER BY start_utf16,id")?;
        let rows = highlights
            .query_map([source_id], |r| {
                Ok(
                    json!({"id":r.get::<_,i64>(0)?,"startUtf16":r.get::<_,i64>(1)?,
            "endUtf16":r.get::<_,i64>(2)?,"quote":r.get::<_,String>(3)?}),
                )
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let mut ideas=tx.prepare("SELECT id,article,highlight FROM idea WHERE source=? AND highlight IS NOT NULL ORDER BY id")?;
        let uses=ideas.query_map([source_id],|r|Ok(json!({"ideaId":r.get::<_,i64>(0)?,"articleId":r.get::<_,i64>(1)?,"highlightId":r.get::<_,i64>(2)?})))?.collect::<Result<Vec<_>,_>>()?;
        Ok(json!({"sourceId":source_id,"articleIds":ids,"highlights":rows,"ideaUses":uses}))
    })
}
#[test]
fn links_are_atomic_and_idempotent() {
    let dir = tempfile::tempdir().unwrap();
    let mut w = Workspace::load(dir.path()).unwrap();
    let a = w.create("a.md", "").unwrap();
    let tx = w.transaction().unwrap();
    tx.execute("INSERT INTO source(content) VALUES('test')", [])
        .unwrap();
    let id = tx.last_insert_rowid();
    assert!(
        tx.query_row("SELECT created_ms FROM source WHERE id=?", [id], |r| r
            .get::<_, i64>(0))
            .unwrap()
            > 0
    );
    tx.commit().unwrap();
    assert!(link(&mut w, a.id, &[id, -1]).is_err());
    assert_eq!(link(&mut w, a.id, &[id, id]).unwrap(), 1);
    assert_eq!(link(&mut w, a.id, &[id]).unwrap(), 0);
}

#[test]
fn migrated_workspace_searches_all_record_types_without_rewriting_old_sources() {
    let dir = tempfile::tempdir().unwrap();
    let conn = rusqlite::Connection::open(dir.path().join("writing.sqlite3")).unwrap();
    conn.execute_batch(include_str!("writing.sql")).unwrap();
    conn.execute_batch(include_str!("import/schema_v2.sql"))
        .unwrap();
    conn.execute_batch(
        "INSERT INTO article VALUES(1,'a.md','a.md');
        INSERT INTO source VALUES(2,'😀中中','book');
        INSERT INTO article_source VALUES(1,2);
        INSERT INTO highlight VALUES(3,2,2,4,'中中');
        INSERT INTO idea VALUES(4,1,'中中',2,3);
        INSERT INTO discussion VALUES(5,'讨论',NULL);
        INSERT INTO message VALUES(6,5,'user','中中',NULL);
        INSERT INTO article_discussion VALUES(1,5);",
    )
    .unwrap();
    drop(conn);
    let mut w = Workspace::load(dir.path()).unwrap();
    std::fs::write(dir.path().join("articles/a.md"), "中中").unwrap();
    for kind in ["article", "source", "highlight", "idea", "message"] {
        let rows = search(&mut w, "中", Some(kind)).unwrap();
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|row| row["kind"] == kind));
    }
    assert_eq!(search(&mut w, "中", None).unwrap().len(), 10);
    let tx = w.transaction().unwrap();
    assert!(tx
        .prepare("SELECT 1 FROM source WHERE id=2 AND created_ms IS NULL AND origin='book'")
        .unwrap()
        .exists([])
        .unwrap());
}
