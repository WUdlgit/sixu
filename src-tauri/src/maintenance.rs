use crate::{commands::writing_root, settings};
use serde::Serialize;
use sixu_writer::{backup, import, Result as CoreResult};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{ipc::Channel, AppHandle, Manager};

fn store(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .document_dir()
        .map(|d| d.join("思序写作备份"))
        .map_err(|e| e.to_string())
}

fn restore_parent(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .document_dir()
        .map(|d| d.join("思序写作恢复"))
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn restore_stamp() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("workspace-{secs}")
}

fn unique_restore_target(parent: &Path, base_name: &str) -> PathBuf {
    let first = parent.join(base_name);
    if !first.exists() {
        return first;
    }
    for index in 2..=999 {
        let candidate = parent.join(format!("{base_name}-{index}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    parent.join(format!("{base_name}-new"))
}

fn dir_is_non_empty(path: &Path) -> bool {
    std::fs::read_dir(path)
        .ok()
        .and_then(|mut entries| entries.next())
        .is_some()
}

#[cfg(windows)]
fn run_powershell_dialog(script: &str) -> Result<Option<PathBuf>, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let wrapped = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
         Add-Type -AssemblyName System.Windows.Forms; {script}"
    );
    let output = std::process::Command::new("powershell")
        .args(["-NoProfile", "-STA", "-Command", &wrapped])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("无法打开系统选择窗口：{e}"))?;
    if !output.status.success() {
        return Err("系统选择窗口未能完成操作".into());
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() {
        Ok(None)
    } else {
        Ok(Some(PathBuf::from(text)))
    }
}

#[cfg(not(windows))]
fn run_powershell_dialog(_script: &str) -> Result<Option<PathBuf>, String> {
    Ok(None)
}

#[tauri::command]
pub fn default_restore_target(app: AppHandle) -> Result<PathBuf, String> {
    let parent = restore_parent(&app)?;
    Ok(unique_restore_target(&parent, &restore_stamp()))
}

#[tauri::command]
pub async fn pick_backup_source() -> Result<Option<PathBuf>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        run_powershell_dialog(
            "$d = New-Object System.Windows.Forms.OpenFileDialog; \
             $d.Title = '选择旧版思序备份文件'; \
             $d.Filter = '思序旧版备份 (*.ngbackup)|*.ngbackup|所有文件 (*.*)|*.*'; \
             if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.FileName }",
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pick_restore_directory() -> Result<Option<PathBuf>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let picked = run_powershell_dialog(
            "$d = New-Object System.Windows.Forms.FolderBrowserDialog; \
             $d.Description = '选择备份恢复存放位置（若目录非空，将自动在其中新建独立恢复子目录）'; \
             $d.ShowNewFolderButton = $true; \
             if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }",
        )?;
        Ok(picked.map(|dir| {
            if dir.is_dir() && dir_is_non_empty(&dir) {
                unique_restore_target(&dir, &restore_stamp())
            } else {
                dir
            }
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.restart();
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
    let home = app.state::<settings::AppPaths>().app_data.clone();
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
    let root = writing_root(&app);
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
    let root = writing_root(&app);
    let dir = store(&app)?;
    let settings = settings::directory(&app);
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
    let root = writing_root(&app);
    let dir = store(&app)?;
    let home = app.state::<settings::AppPaths>().app_data.clone();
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restore_target_avoids_existing_directory() {
        let temp = tempfile::tempdir().unwrap();
        let base = "workspace-sample";
        let first = unique_restore_target(temp.path(), base);
        assert_eq!(first, temp.path().join(base));
        std::fs::create_dir(&first).unwrap();
        let second = unique_restore_target(temp.path(), base);
        assert_eq!(second, temp.path().join("workspace-sample-2"));
        assert!(!second.exists());
    }
}
