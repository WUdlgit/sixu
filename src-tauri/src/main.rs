#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod workspace;
mod writing;
use std::path::PathBuf;
use tauri::{menu::MenuBuilder, tray::TrayIconBuilder, AppHandle, Manager};

#[tauri::command]
fn data_directory(app: AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

#[tauri::command]
fn save_probe_setting(app: AppHandle) -> Result<(), String> {
    let dir = data_directory(app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let db = rusqlite::Connection::open(dir.join("settings.sqlite3")).map_err(|e| e.to_string())?;
    db.execute_batch("BEGIN; CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT OR REPLACE INTO settings VALUES ('phase1_probe', 'saved'); COMMIT;")
        .map_err(|e| e.to_string())
}

struct WritingRoot(Option<PathBuf>);
fn imported_workspace() -> Result<Option<PathBuf>, String> {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new("--imported-workspace")) {
        return Ok(None);
    }
    let path = PathBuf::from(args.next().ok_or("缺少旁路目录")?)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let receipt = std::fs::read(path.join("import-report.json")).map_err(|e| e.to_string())?;
    let report: serde_json::Value = serde_json::from_slice(&receipt).map_err(|e| e.to_string())?;
    if report["format"] != 1
        || report["verified"] != true
        || !path.join("writing.sqlite3").is_file()
        || !path.join("articles").is_dir()
    {
        return Err("该目录未通过导入对账".into());
    }
    Ok(Some(path))
}
fn main() {
    tauri::Builder::default()
        .manage(WritingRoot(
            imported_workspace().expect("打开旁路工作区失败"),
        ))
        .invoke_handler(tauri::generate_handler![
            data_directory,
            save_probe_setting,
            commands::create_article,
            commands::open_article,
            commands::save_article,
            commands::rename_article,
            commands::change_writing,
            commands::article_context
        ])
        .setup(|app| {
            let config = &app.config().app.windows[0];
            let local = app.path().app_local_data_dir()?;
            tauri::WebviewWindowBuilder::from_config(app.handle(), config)?
                .build()
                .map_err(|error| {
                    std::io::Error::other(format!("main window ({local:?}): {error:?}"))
                })?;
            let menu = MenuBuilder::new(app)
                .text("show", "显示思序写作")
                .text("hide", "隐藏思序写作")
                .text("quit", "退出思序写作")
                .build()?;
            TrayIconBuilder::with_id("writer")
                .tooltip("思序写作")
                .icon(app.default_window_icon().expect("packaged icon").clone())
                .menu(&menu)
                .on_menu_event(|app, event| {
                    if event.id().as_ref() == "quit" {
                        app.exit(0);
                    } else if let Some(window) = app.get_webview_window("main") {
                        let result = match event.id().as_ref() {
                            "show" => window
                                .show()
                                .and_then(|_| window.unminimize())
                                .and_then(|_| window.set_focus()),
                            "hide" => window.hide(),
                            _ => return,
                        };
                        if let Err(error) = result {
                            eprintln!("{error}");
                        }
                    }
                })
                .build(app)
                .map_err(|error| std::io::Error::other(format!("system tray: {error:?}")))?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("desktop runtime failed");
}
