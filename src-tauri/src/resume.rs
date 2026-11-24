use crate::settings::{self, AppPaths};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sixu_writer::Result;
use tauri::{AppHandle, Manager};

const SCHEMA:&str="CREATE TABLE IF NOT EXISTS resume(seq INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace TEXT NOT NULL,path TEXT NOT NULL,path_key TEXT NOT NULL,cursor INTEGER NOT NULL,scroll REAL NOT NULL,
      UNIQUE(workspace,path_key))";
fn connection(app: &AppHandle) -> Result<(Connection, String)> {
    let paths = app.state::<AppPaths>();
    let conn = settings::db(&paths.settings)?;
    conn.execute_batch(SCHEMA)?;
    Ok((
        conn,
        paths
            .workspace
            .canonicalize()?
            .to_str()
            .ok_or("INVALID_ARGUMENT")?
            .to_lowercase(),
    ))
}

fn save(
    conn: &mut Connection,
    workspace: &str,
    path: &str,
    cursor: u32,
    scroll: f64,
) -> Result<()> {
    if !scroll.is_finite() || scroll < 0.0 {
        return Err("INVALID_ARGUMENT".into());
    }
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT OR REPLACE INTO resume(workspace,path,path_key,cursor,scroll) VALUES(?,?,?,?,?)",
        params![workspace, path, path.to_lowercase(), cursor, scroll],
    )?;
    tx.execute("DELETE FROM resume WHERE seq IN (SELECT seq FROM resume WHERE workspace=? ORDER BY seq DESC LIMIT -1 OFFSET 100)",[workspace])?;
    tx.commit()?;
    Ok(())
}
#[tauri::command]
pub fn save_resume_state(
    app: AppHandle,
    path: String,
    cursor_utf16: u32,
    scroll_top: f64,
) -> std::result::Result<(), String> {
    (|| -> Result<()> {
        crate::workspace::checked_path(
            &app.state::<AppPaths>().workspace.join("articles"),
            &path,
            false,
        )?;
        let (mut conn, key) = connection(&app)?;
        save(&mut conn, &key, &path, cursor_utf16, scroll_top)
    })()
    .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn get_resume_state(
    app: AppHandle,
    path: Option<String>,
) -> std::result::Result<Option<Value>, String> {
    (|| -> Result<_> {
        let (conn,key)=connection(&app)?;
        Ok(conn.query_row("SELECT path,cursor,scroll FROM resume WHERE workspace=?1 AND (?2 IS NULL OR path_key=?2) ORDER BY seq DESC LIMIT 1",
            params![key,path.map(|p|p.to_lowercase())],|r|Ok(json!({"path":r.get::<_,String>(0)?,"cursorUtf16":r.get::<_,u32>(1)?,"scrollTop":r.get::<_,f64>(2)?}))).optional()?)
    })().map_err(|e|e.to_string())
}
#[test]
fn resume_evicts_least_recent_per_workspace() {
    let mut conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(SCHEMA).unwrap();
    for i in 0..100 {
        save(&mut conn, "a", &format!("{i}.md"), 0, 0.).unwrap();
    }
    save(&mut conn, "b", "1.md", 0, 0.).unwrap();
    save(&mut conn, "a", "0.md", 3, 4.).unwrap();
    save(&mut conn, "a", "100.md", 0, 0.).unwrap();
    assert_eq!(
        conn.query_row("SELECT count(*) FROM resume", [], |r| r.get::<_, usize>(0))
            .unwrap(),
        101
    );
    assert!(!conn
        .prepare("SELECT 1 FROM resume WHERE workspace='a' AND path='1.md'")
        .unwrap()
        .exists([])
        .unwrap());
}
