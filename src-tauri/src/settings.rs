use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use sixu_writer::Result;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Clone)]
pub struct AppPaths {
    pub app_data: PathBuf,
    pub workspace: PathBuf,
    pub settings: PathBuf,
}

impl AppPaths {
    pub fn resolve(app_data: PathBuf, cli_workspace: Option<PathBuf>) -> Result<Self> {
        let workspace = match cli_workspace {
            Some(path) => path,
            None => active(&app_data)?.unwrap_or_else(|| app_data.clone()),
        };
        let settings = if workspace.join("restore-report.json").is_file() {
            workspace.clone()
        } else {
            app_data.clone()
        };
        Ok(Self {
            app_data,
            workspace,
            settings,
        })
    }
}

pub fn receipt_name(path: &Path) -> &'static str {
    if path.join("restore-report.json").is_file() {
        "restore-report.json"
    } else {
        "import-report.json"
    }
}

pub fn directory(app: &AppHandle) -> PathBuf {
    app.state::<AppPaths>().settings.clone()
}
pub(crate) fn db(dir: &Path) -> Result<Connection> {
    std::fs::create_dir_all(dir)?;
    let conn = Connection::open(dir.join("settings.sqlite3"))?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)",
    )?;
    conn.execute_batch("CREATE TABLE IF NOT EXISTS memory(id INTEGER PRIMARY KEY AUTOINCREMENT,body TEXT NOT NULL, enabled INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS prompt(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,body TEXT NOT NULL,scene TEXT NOT NULL CHECK(scene IN ('chat','edit')));")?;
    Ok(conn)
}
fn value(conn: &Connection, key: &str) -> Result<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM settings WHERE key=?", [key], |r| {
            r.get(0)
        })
        .optional()?)
}
pub fn verified(path: &Path, receipt: &str) -> Result<PathBuf> {
    let path = path.canonicalize()?;
    let report: serde_json::Value = serde_json::from_slice(&std::fs::read(path.join(receipt))?)?;
    if report["format"] != 1
        || report["verified"] != true
        || !path.join("writing.sqlite3").is_file()
        || !path.join("articles").is_dir()
    {
        return Err("工作区未通过对账".into());
    }
    Ok(path)
}
pub fn activate(dir: &Path, path: &Path, receipt: &str) -> Result<()> {
    let path = verified(path, receipt)?;
    db(dir)?.execute(
        "INSERT OR REPLACE INTO settings VALUES ('active_workspace',?)",
        [path.to_str().ok_or("路径编码无效")?],
    )?;
    Ok(())
}
pub fn active(dir: &Path) -> Result<Option<PathBuf>> {
    if !dir.join("settings.sqlite3").exists() {
        return Ok(None);
    }
    value(&db(dir)?, "active_workspace")?
        .map(|s| {
            let path = PathBuf::from(s);
            verified(&path, receipt_name(&path))
        })
        .transpose()
}
pub struct Config {
    pub base_url: String,
    pub model: String,
    pub key: String,
}
#[derive(Serialize)]
pub struct PublicSettings {
    base_url: String,
    model: String,
    api_key_set: bool,
}
impl Config {
    fn public(self) -> PublicSettings {
        PublicSettings {
            base_url: self.base_url,
            model: self.model,
            api_key_set: !self.key.is_empty(),
        }
    }
}
fn config(dir: &Path) -> Result<Config> {
    let conn = if dir.join("settings.sqlite3").is_file() {
        Some(db(dir)?)
    } else {
        None
    };
    let tx = conn
        .as_ref()
        .map(Connection::unchecked_transaction)
        .transpose()?;
    let get = |key: &str| -> Result<String> {
        let saved = tx.as_ref().map(|c| value(c, key)).transpose()?.flatten();
        Ok(saved
            .or_else(|| std::env::var(key).ok())
            .unwrap_or_default())
    };
    Ok(Config {
        base_url: get("SIXU_AI_BASE_URL")?,
        model: get("SIXU_AI_MODEL")?,
        key: get("SIXU_AI_API_KEY")?,
    })
}
pub fn effective(app: &AppHandle) -> std::result::Result<Config, String> {
    config(&directory(app)).map_err(|e| e.to_string())
}
#[tauri::command]
pub fn get_ai_settings(app: AppHandle) -> std::result::Result<PublicSettings, String> {
    Ok(effective(&app)?.public())
}
fn save(
    dir: &Path,
    base_url: String,
    model: String,
    api_key: Option<String>,
) -> Result<PublicSettings> {
    let mut conn = db(dir)?;
    let tx = conn.transaction()?;
    for (k, v) in [
        ("SIXU_AI_BASE_URL", Some(base_url)),
        ("SIXU_AI_MODEL", Some(model)),
        ("SIXU_AI_API_KEY", api_key),
    ] {
        if let Some(v) = v {
            if v.trim().is_empty() {
                tx.execute("DELETE FROM settings WHERE key=?", [k])?;
            } else {
                tx.execute(
                    "INSERT OR REPLACE INTO settings VALUES (?,?)",
                    [k, v.trim()],
                )?;
            }
        }
    }
    tx.commit()?;
    Ok(config(dir)?.public())
}
#[tauri::command]
pub fn save_ai_settings(
    app: AppHandle,
    base_url: String,
    model: String,
    api_key: Option<String>,
) -> std::result::Result<PublicSettings, String> {
    save(&directory(&app), base_url, model, api_key).map_err(|e| e.to_string())
}

const UI_LAYOUT_KEY: &str = "ui_layout";

fn read_layout(dir: &Path) -> Result<Option<String>> {
    if !dir.join("settings.sqlite3").is_file() {
        return Ok(None);
    }
    value(&db(dir)?, UI_LAYOUT_KEY)
}

fn write_layout(dir: &Path, state: &str) -> Result<()> {
    let conn = db(dir)?;
    if state.trim().is_empty() {
        conn.execute("DELETE FROM settings WHERE key=?", [UI_LAYOUT_KEY])?;
    } else {
        conn.execute(
            "INSERT OR REPLACE INTO settings VALUES (?,?)",
            [UI_LAYOUT_KEY, state],
        )?;
    }
    Ok(())
}

/// 读取持久化在设置库中的多窗格布局 JSON；未保存过时返回 None。
#[tauri::command]
pub fn get_layout_state(app: AppHandle) -> std::result::Result<Option<String>, String> {
    read_layout(&directory(&app)).map_err(|e| e.to_string())
}

/// 将多窗格布局 JSON 写入设置库；传空串时清除已存布局。
#[tauri::command]
pub fn save_layout_state(app: AppHandle, state: String) -> std::result::Result<(), String> {
    write_layout(&directory(&app), &state).map_err(|e| e.to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn secret_stays_in_backend() {
        let tmp = tempfile::tempdir().unwrap();
        let secret = "only-for-test";
        let reply = save(
            tmp.path(),
            "https://example.invalid".into(),
            "mock".into(),
            Some(secret.into()),
        )
        .unwrap();
        for view in [reply, config(tmp.path()).unwrap().public()] {
            let json = serde_json::to_value(view).unwrap();
            assert_eq!(json["api_key_set"], true);
            assert!(!json.to_string().contains(secret));
        }
        assert_eq!(config(tmp.path()).unwrap().key, secret);
    }
    #[test]
    fn failed_receipt_preserves_pointer() {
        let dir = tempfile::tempdir().unwrap();
        let good = tempfile::tempdir().unwrap();
        let bad = tempfile::tempdir().unwrap();
        for (path, ok) in [(good.path(), true), (bad.path(), false)] {
            std::fs::create_dir(path.join("articles")).unwrap();
            std::fs::write(path.join("writing.sqlite3"), []).unwrap();
            std::fs::write(
                path.join("import-report.json"),
                serde_json::json!({"format":1,"verified":ok}).to_string(),
            )
            .unwrap();
        }
        activate(dir.path(), good.path(), "import-report.json").unwrap();
        assert!(activate(dir.path(), bad.path(), "import-report.json").is_err());
        assert_eq!(
            active(dir.path()).unwrap().unwrap(),
            good.path().canonicalize().unwrap()
        );
    }
    #[test]
    fn app_paths_resolves_workspace_and_settings_consistently() {
        let app_data = tempfile::tempdir().unwrap();
        let imported = tempfile::tempdir().unwrap();
        let restored = tempfile::tempdir().unwrap();
        for (path, receipt) in [
            (imported.path(), "import-report.json"),
            (restored.path(), "restore-report.json"),
        ] {
            std::fs::create_dir(path.join("articles")).unwrap();
            std::fs::write(path.join("writing.sqlite3"), []).unwrap();
            std::fs::write(
                path.join(receipt),
                serde_json::json!({"format":1,"verified":true}).to_string(),
            )
            .unwrap();
        }
        let default_paths = AppPaths::resolve(app_data.path().to_path_buf(), None).unwrap();
        assert_eq!(default_paths.workspace, app_data.path());
        assert_eq!(default_paths.settings, app_data.path());

        activate(app_data.path(), imported.path(), "import-report.json").unwrap();
        let import_paths = AppPaths::resolve(app_data.path().to_path_buf(), None).unwrap();
        assert_eq!(
            import_paths.workspace,
            imported.path().canonicalize().unwrap()
        );
        assert_eq!(import_paths.settings, app_data.path());

        let cli_restored = restored.path().canonicalize().unwrap();
        let restore_paths =
            AppPaths::resolve(app_data.path().to_path_buf(), Some(cli_restored.clone())).unwrap();
        assert_eq!(restore_paths.workspace, cli_restored);
        assert_eq!(restore_paths.settings, cli_restored);
    }
    #[test]
    fn layout_state_roundtrip_and_clear() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read_layout(dir.path()).unwrap(), None);
        let payload = r#"{"panes":["editor","materials"],"weights":[0.6,0.4],"drawerOpen":true}"#;
        write_layout(dir.path(), payload).unwrap();
        assert_eq!(read_layout(dir.path()).unwrap().as_deref(), Some(payload));
        write_layout(dir.path(), "").unwrap();
        assert_eq!(read_layout(dir.path()).unwrap(), None);
    }
}
