#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ai;
mod catalog;
mod commands;
mod maintenance;
mod acquisition;
mod preferences;
mod resume;
mod settings;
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
    let dir = app.state::<settings::AppPaths>().settings.clone();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let db = rusqlite::Connection::open(dir.join("settings.sqlite3")).map_err(|e| e.to_string())?;
    db.execute_batch("BEGIN; CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT OR REPLACE INTO settings VALUES ('phase1_probe', 'saved'); COMMIT;")
        .map_err(|e| e.to_string())
}

fn imported_workspace() -> Result<Option<PathBuf>, String> {
    let mut args = std::env::args_os().skip(1);
    let option = args.next();
    let restored = option.as_deref() == Some(std::ffi::OsStr::new("--restored-workspace"));
    if !restored && option.as_deref() != Some(std::ffi::OsStr::new("--imported-workspace")) {
        return Ok(None);
    }
    let path = PathBuf::from(args.next().ok_or("缺少旁路目录")?)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    settings::verified(
        &path,
        if restored {
            "restore-report.json"
        } else {
            "import-report.json"
        },
    )
    .map(Some)
    .map_err(|e| e.to_string())
}
fn main() {
    tauri::Builder::default()
        .manage(ai::Active::default())
        .invoke_handler(tauri::generate_handler![
            acquisition::fetch_url_text,
            acquisition::extract_file_text,
            commands::list_articles,
            catalog::search_workspace,
            catalog::list_all_sources,
            catalog::batch_link_sources,
            catalog::source_highlights_all,
            resume::get_resume_state,
            resume::save_resume_state,
            preferences::list_memories,
            preferences::save_memory,
            preferences::delete_memory,
            preferences::list_prompts,
            preferences::save_prompt,
            preferences::delete_prompt,
            settings::get_ai_settings,
            settings::save_ai_settings,
            settings::get_layout_state,
            settings::save_layout_state,
            maintenance::import_legacy_backup,
            maintenance::list_backups,
            maintenance::create_backup_now,
            maintenance::restore_backup,
            maintenance::default_restore_target,
            maintenance::pick_backup_source,
            maintenance::pick_restore_directory,
            maintenance::restart_app,
            ai::stream_ai,
            ai::cancel_ai,
            data_directory,
            save_probe_setting,
            commands::create_article,
            commands::open_article,
            commands::save_article,
            commands::rename_article,
            commands::delete_article,
            commands::delete_discussion,
            commands::change_writing,
            commands::article_discussions,
            commands::free_discussions,
            commands::article_context
        ])
        .setup(|app| {
            let default_root = app.path().app_data_dir()?;
            let paths = settings::AppPaths::resolve(default_root, imported_workspace()?)?;
            app.manage(paths.clone());
            let root = paths.workspace;
            let settings = paths.settings;
            let app_handle = app.handle().clone();
            std::thread::Builder::new()
                .name("local-backup".into())
                .spawn(move || loop {
                    if root.join("writing.sqlite3").is_file() {
                        let result = app_handle
                            .path()
                            .document_dir()
                            .map_err(|e| e.to_string())
                            .and_then(|dir| {
                                sixu_writer::backup::create_with_settings(
                                    &root,
                                    &settings,
                                    &dir.join("思序写作备份"),
                                    true,
                                )
                                .map_err(|e| e.to_string())
                            });
                        if let Err(error) = result {
                            eprintln!("自动备份：{error}");
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_secs(3600));
                })?;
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
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                            let _ = window.close();
                        }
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
