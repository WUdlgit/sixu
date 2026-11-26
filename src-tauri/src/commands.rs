use super::{
    workspace::{Document, Workspace},
    writing::{ArticleDiscussions, Change, Context},
};
use tauri::{AppHandle, Manager};

pub(crate) fn writing_root(app: &AppHandle) -> std::path::PathBuf {
    app.state::<crate::settings::AppPaths>().workspace.clone()
}

pub(crate) fn run<T>(
    app: AppHandle,
    call: impl FnOnce(&mut Workspace) -> Result<T, super::workspace::Error>,
) -> Result<T, String> {
    let dir = writing_root(&app);
    Workspace::load(&dir)
        .and_then(|mut w| call(&mut w))
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn create_article(app: AppHandle, path: String, text: String) -> Result<Document, String> {
    run(app, |w| w.create(&path, &text))
}
#[tauri::command]
pub fn open_article(app: AppHandle, path: String) -> Result<Document, String> {
    run(app, |w| w.open(&path))
}
#[tauri::command]
pub fn save_article(
    app: AppHandle,
    id: i64,
    version: String,
    text: String,
) -> Result<Document, String> {
    run(app, |w| w.save(id, &version, &text))
}
#[tauri::command]
pub fn rename_article(app: AppHandle, id: i64, path: String) -> Result<(), String> {
    run(app, |w| w.rename(id, &path))
}
#[tauri::command]
pub fn delete_article(app: AppHandle, path: String) -> Result<(), String> {
    run(app, |w| w.delete_article(&path))
}
#[tauri::command]
pub fn delete_discussion(app: AppHandle, id: i64) -> Result<(), String> {
    run(app, |w| w.delete_discussion(id))
}
#[tauri::command]
pub fn change_writing(app: AppHandle, id: i64, changes: Vec<Change>) -> Result<Vec<i64>, String> {
    run(app, |w| w.change(id, changes))
}
#[tauri::command]
pub fn article_context(app: AppHandle, id: i64) -> Result<Context, String> {
    run(app, |w| w.context(id))
}

#[tauri::command]
pub fn list_articles(app: AppHandle) -> Result<Vec<super::workspace::ArticleEntry>, String> {
    run(app, Workspace::list)
}

#[tauri::command]
pub fn article_discussions(app: AppHandle, id: i64) -> Result<ArticleDiscussions, String> {
    run(app, |w| w.discussions(id))
}

#[tauri::command]
pub fn free_discussions(app: AppHandle) -> Result<ArticleDiscussions, String> {
    run(app, Workspace::free_discussions)
}
