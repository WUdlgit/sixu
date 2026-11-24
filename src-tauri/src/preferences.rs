use crate::settings::{db, directory};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use sixu_writer::Result;
use std::path::Path;
use tauri::AppHandle;

fn ipc<T>(result: Result<T>) -> std::result::Result<T, String> {
    result.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_memories(app: AppHandle) -> std::result::Result<Vec<Value>, String> {
    ipc((|| {
        let conn = db(&directory(&app))?;
        let mut stmt = conn.prepare("SELECT id,body,enabled FROM memory ORDER BY id")?;
        let rows=stmt.query_map([],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"body":r.get::<_,String>(1)?, "enabled":r.get::<_,bool>(2)?})))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    })())
}

#[tauri::command]
pub fn save_memory(
    app: AppHandle,
    id: Option<i64>,
    body: String,
    enabled: bool,
) -> std::result::Result<i64, String> {
    ipc((|| {
        if body.trim().is_empty() {
            return Err("INVALID_ARGUMENT".into());
        }
        let conn = db(&directory(&app))?;
        if let Some(id) = id {
            if conn.execute(
                "UPDATE memory SET body=?,enabled=? WHERE id=?",
                params![body, enabled, id],
            )? == 0
            {
                return Err("NOT_FOUND".into());
            }
            Ok(id)
        } else {
            conn.execute(
                "INSERT INTO memory(body,enabled) VALUES(?,?)",
                params![body, enabled],
            )?;
            Ok(conn.last_insert_rowid())
        }
    })())
}

#[tauri::command]
pub fn delete_memory(app: AppHandle, id: i64) -> std::result::Result<(), String> {
    ipc((|| {
        if db(&directory(&app))?.execute("DELETE FROM memory WHERE id=?", [id])? == 0 {
            return Err("NOT_FOUND".into());
        }
        Ok(())
    })())
}
#[tauri::command]
pub fn list_prompts(app: AppHandle) -> std::result::Result<Vec<Value>, String> {
    ipc((|| {
        let conn = db(&directory(&app))?;
        let mut stmt = conn.prepare("SELECT id,name,body,scene FROM prompt ORDER BY id")?;
        let rows=stmt.query_map([],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"name":r.get::<_,String>(1)?, "body":r.get::<_,String>(2)?, "scene":r.get::<_,String>(3)?})))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    })())
}

#[tauri::command]
pub fn save_prompt(
    app: AppHandle,
    id: Option<i64>,
    name: String,
    body: String,
    scene: String,
) -> std::result::Result<i64, String> {
    ipc((|| {
        if body.trim().is_empty()
            || name.trim().is_empty()
            || !matches!(scene.as_str(), "chat" | "edit")
        {
            return Err("INVALID_ARGUMENT".into());
        }
        let conn = db(&directory(&app))?;
        if let Some(id) = id {
            if conn.execute(
                "UPDATE prompt SET name=?,body=?,scene=? WHERE id=?",
                params![name, body, scene, id],
            )? == 0
            {
                return Err("NOT_FOUND".into());
            }
            Ok(id)
        } else {
            conn.execute(
                "INSERT INTO prompt(name,body,scene) VALUES(?,?,?)",
                params![name, body, scene],
            )?;
            Ok(conn.last_insert_rowid())
        }
    })())
}

#[tauri::command]
pub fn delete_prompt(app: AppHandle, id: i64) -> std::result::Result<(), String> {
    ipc((|| {
        if db(&directory(&app))?.execute("DELETE FROM prompt WHERE id=?", [id])? == 0 {
            return Err("NOT_FOUND".into());
        }
        Ok(())
    })())
}
pub fn system_text(
    dir: &Path,
    base: &str,
    scene: &str,
    memories: bool,
    prompt: Option<i64>,
) -> Result<String> {
    let mut result = base.to_owned();
    if !memories && prompt.is_none() {
        return Ok(result);
    }
    let mut conn = db(dir)?;
    let tx = conn.transaction()?;
    if memories {
        let mut stmt = tx.prepare("SELECT body FROM memory WHERE enabled=1 ORDER BY id")?;
        for body in stmt.query_map([], |r| r.get::<_, String>(0))? {
            result.push_str("\n\n写作记忆：\n");
            result.push_str(&body?);
        }
    }
    if let Some(id) = prompt {
        let body: String = tx
            .query_row(
                "SELECT body FROM prompt WHERE id=? AND scene=?",
                params![id, scene],
                |r| r.get(0),
            )
            .optional()?
            .ok_or("PROMPT_UNAVAILABLE")?;
        result.push_str("\n\n提示词模板：\n");
        result.push_str(&body);
    }
    Ok(result)
}

#[test]
fn optional_context_preserves_old_settings_and_base_message() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(
        system_text(dir.path(), "base", "chat", false, None).unwrap(),
        "base"
    );
    let path = dir.path().join("settings.sqlite3");
    assert!(!path.exists());
    rusqlite::Connection::open(path).unwrap().execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL); INSERT INTO settings VALUES('legacy','value')").unwrap();
    let conn = db(dir.path()).unwrap();
    assert_eq!(
        conn.query_row("SELECT value FROM settings WHERE key='legacy'", [], |r| {
            r.get::<_, String>(0)
        })
        .unwrap(),
        "value"
    );
    conn.execute_batch("INSERT INTO memory(body,enabled) VALUES('use',1),('skip',0); INSERT INTO prompt(name,body,scene) VALUES('p','template','edit')").unwrap();
    let result = system_text(dir.path(), "base", "edit", true, Some(1)).unwrap();
    assert!(result.contains("use") && result.contains("template") && !result.contains("skip"));
    assert!(system_text(dir.path(), "base", "chat", false, Some(1)).is_err());
}
