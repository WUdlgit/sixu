use crate::{commands::writing_root, settings};
use serde::Serialize;
use sixu_writer::{backup, import, Result as CoreResult};
use std::path::PathBuf;
use tauri::{ipc::Channel, AppHandle, Manager};

fn store(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .document_dir()
        .map(|d| d.join("思序写作备份"))
        .map_err(|e| e.to_string())
}
async fn background<T: Send + 'static>(
    progress: Channel<&'static str>,
    work: impl FnOnce(&Channel<&'static str>) -> CoreResult<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        progress.send("started").map_err(|e| e.to_string())?;
        let result = work(&progress).map_err(|e| e.to_string());
        let _ = progress.send(if result.is_ok() { "finished" } else { "failed" });
        result
    })
    .await
    .map_err(|e| e.to_string())?
}
#[derive(Serialize)]
pub struct Imported {
    workspace: PathBuf,
    report: import::Report,
    restart_required: bool,
}
#[tauri::command]
pub async fn import_legacy_backup(
    app: AppHandle,
    source: PathBuf,
    progress: Channel<&'static str>,
) -> Result<Imported, String> {
    let home = app.path().app_data_dir().map_err(|e| e.to_string())?;
    background(progress, move |events| {
        let parent = home.join("imported-workspaces");
        std::fs::create_dir_all(&parent)?;
        let temp = tempfile::Builder::new()
            .prefix("import-")
            .tempdir_in(parent)?;
        let workspace = temp.path().join("workspace");
        let _ = events.send("importing");
        let report = import::run(&import::Options {
            source,
            destination: workspace.clone(),
            ..Default::default()
        })?;
        let _ = temp.keep();
        if report.verified {
            let _ = events.send("activating");
            settings::activate(&home, &workspace, "import-report.json")?;
        }
        Ok(Imported {
            workspace,
            restart_required: report.verified,
            report,
        })
    })
    .await
}
#[tauri::command]
pub async fn list_backups(
    app: AppHandle,
    progress: Channel<&'static str>,
) -> Result<Vec<backup::Candidate>, String> {
    let root = writing_root(&app)?;
    let dir = store(&app)?;
    background(progress, move |events| {
        let _ = events.send("checking_snapshots");
        backup::list(&root, &dir)
    })
    .await
}
#[tauri::command]
pub async fn create_backup_now(
    app: AppHandle,
    progress: Channel<&'static str>,
) -> Result<PathBuf, String> {
    let root = writing_root(&app)?;
    let dir = store(&app)?;
    let settings = settings::directory(&app)?;
    background(progress, move |events| {
        crate::workspace::Workspace::load(&root)?;
        let _ = events.send("creating_snapshot");
        backup::create_with_settings(&root, &settings, &dir, false)?
            .ok_or_else(|| "未创建快照".into())
    })
    .await
}
#[derive(Serialize)]
pub struct Restored {
    workspace: PathBuf,
    snapshot: PathBuf,
    restart_required: bool,
}
#[tauri::command]
pub async fn restore_backup(
    app: AppHandle,
    target: PathBuf,
    progress: Channel<&'static str>,
) -> Result<Restored, String> {
    let root = writing_root(&app)?;
    let dir = store(&app)?;
    let home = app.path().app_data_dir().map_err(|e| e.to_string())?;
    background(progress, move |events| {
        let _ = events.send("restoring");
        let snapshot = backup::restore(&root, &dir, &target)?;
        let _ = events.send("activating");
        settings::activate(&home, &target, "restore-report.json")?;
        Ok(Restored {
            workspace: target,
            snapshot,
            restart_required: true,
        })
    })
    .await
}
