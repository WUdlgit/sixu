use crate::{commands, workspace::{Error, Workspace}};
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
        let before: String = body[..start].chars().rev().take(32).collect::<Vec<_>>().into_iter().rev().collect();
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

pub(crate) fn search(w: &mut Workspace, query: &str, scope: Option<&str>) -> Result<Vec<Value>, Error> {
    if query.is_empty() || !matches!(scope,None|Some("article"|"source"|"highlight"|"idea"|"message")) {
        return Err(Error::Invalid("INVALID_ARGUMENT".into()));
    }
    let mut out = Vec::new();
    if scope.is_none() || scope == Some("article") {
        for a in w.list()? {
            hits(&mut out,json!({"kind":"article","articleId":a.id,"path":a.path}),&w.read_text(&a.path)?,query);
        }
    }
    let tx = w.transaction()?;
    for (kind,owner,sql) in [
        ("source","sourceId","SELECT id,id,content FROM source ORDER BY id"),
        ("highlight","sourceId","SELECT id,source,quote FROM highlight ORDER BY id"),
        ("idea","articleId","SELECT id,article,text FROM idea ORDER BY id"),
        ("message","discussionId","SELECT id,discussion,body FROM message ORDER BY id"),
    ] {
        if scope.is_some_and(|s| s != kind) { continue; }
        let mut stmt = tx.prepare(sql)?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let mut identity = json!({"kind":kind,"id":row.get::<_,i64>(0)?});
            identity[owner] = json!(row.get::<_,i64>(1)?);
            hits(&mut out,identity,&row.get::<_,String>(2)?,query);
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn search_workspace(app: AppHandle, query: String, scope: Option<String>) -> Result<Vec<Value>,String> {
    tauri::async_runtime::spawn_blocking(move || commands::run(app, |w| search(w,&query,scope.as_deref())))
        .await.map_err(|e| e.to_string())?
}

#[test]
fn literal_hits_after_astral_character() {
    let dir=tempfile::tempdir().unwrap();
    let mut w=Workspace::load(dir.path()).unwrap();
    let q="中文%_['";
    w.create("稿.md",&format!("😀{q}{q}")).unwrap();
    let result=search(&mut w,q,None).unwrap();
    assert_eq!(result.len(),2);
    assert_eq!(result[0]["startChar"],1);
    assert_eq!(result[0]["startUtf16"],2);
    assert_eq!(result[0]["endUtf16"],result[1]["startUtf16"]);
}
