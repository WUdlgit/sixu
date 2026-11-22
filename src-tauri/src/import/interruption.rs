use super::*;
#[test]
fn process_exit_before_publish_then_retry() {
    const CHILD: &str = "SIXU_IMPORT_TEST_ABORT_BEFORE_PUBLISH";
    if let Some(root) = std::env::var_os(CHILD) {
        let root = PathBuf::from(root);
        run(&Options {
            source: root.join("snapshot"),
            destination: root.join("dest"),
            ..Default::default()
        })
        .unwrap();
        panic!("expected injected interruption");
    }
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    fs::create_dir_all(root.join("snapshot/article")).unwrap();
    fs::write(root.join("snapshot/article/story.md"), b"draft\r\n").unwrap();
    let conn = Connection::open(root.join("snapshot/note.db")).unwrap();
    conn.execute_batch(
        "CREATE TABLE marks(id INTEGER,content TEXT); INSERT INTO marks VALUES(1,'material');",
    )
    .unwrap();
    drop(conn);
    fs::create_dir(root.join("dest")).unwrap();
    let source_before = files::inventory(&root.join("snapshot")).unwrap();
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "import::interruption::process_exit_before_publish_then_retry",
        ])
        .env(CHILD, root)
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(74));
    assert_eq!(fs::read_dir(root.join("dest")).unwrap().count(), 0);
    let opt = Options {
        source: root.join("snapshot"),
        destination: root.join("dest"),
        ..Default::default()
    };
    assert!(run(&opt).unwrap().verified);
    assert!(run(&opt).unwrap().verified);
    assert_eq!(source_before, files::inventory(&opt.source).unwrap());
}
