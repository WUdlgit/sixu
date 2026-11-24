use super::*;
use crate::writing::Change::*;
use tempfile::tempdir;

#[test]
fn files_roundtrip_and_conflicts() {
    let dir = tempdir().unwrap();
    let mut w = Workspace::load(dir.path()).unwrap();
    let original = "\u{feff}# 初稿\r\n![图](../images/a.png)\r\n";
    let a = w.create("甲/草稿.md", original).unwrap();
    let b = w.create("乙/草稿.md", "乙").unwrap();
    assert_ne!(a.id, b.id);
    assert!(w.create("甲/草稿.md", "覆盖").is_err());
    assert!(w.rename(a.id, "乙/草稿.md").is_err());
    let p = w.root.join("甲/草稿.md");
    w.save(a.id, &a.version, original).unwrap();
    assert_eq!(fs::read(&p).unwrap(), original.as_bytes());
    let saved = w.save(a.id, &a.version, "同长一").unwrap();
    fs::write(&p, "同长二").unwrap();
    assert!(matches!(
        w.save(a.id, &saved.version, "第三版"),
        Err(Error::Conflict)
    ));
    assert_eq!(fs::read_to_string(&p).unwrap(), "同长二");
    fs::remove_file(&p).unwrap();
    assert!(w.save(a.id, &saved.version, "复活").is_err());
    assert!(!p.exists());
    assert_eq!(w.open("乙/草稿.md").unwrap().text, "乙");
}

#[test]
fn associations_survive_rename_and_restart() {
    let dir = tempdir().unwrap();
    let mut w = Workspace::load(dir.path()).unwrap();
    let a = w.create("一/a.md", "![图](image.png)").unwrap();
    fs::write(w.root.join("一/image.png"), b"image").unwrap();
    let add = |w: &mut Workspace, c| w.change(a.id, vec![c]).unwrap()[0];
    let source = add(
        &mut w,
        Source {
            content: "甲😀乙".into(),
            origin: Some("book".into()),
        },
    );
    let highlight = add(
        &mut w,
        Highlight {
            source,
            start: 1,
            end: 3,
            quote: "😀".into(),
        },
    );
    assert!(w
        .change(
            a.id,
            vec![Highlight {
                source,
                start: 1,
                end: 2,
                quote: "😀".into()
            }]
        )
        .is_err());
    let idea = add(
        &mut w,
        Idea {
            text: "观点".into(),
            source: Some(source),
            highlight: Some(highlight),
        },
    );
    let chapter = add(
        &mut w,
        Chapter {
            title: "第一章".into(),
            position: 0,
        },
    );
    let discussion = add(
        &mut w,
        Discussion {
            title: "讨论".into(),
        },
    );
    let message = add(
        &mut w,
        Message {
            discussion,
            role: "user".into(),
            body: "证据？".into(),
        },
    );
    add(
        &mut w,
        PlaceMessage {
            chapter,
            discussion,
            message,
            position: 1,
        },
    );
    add(
        &mut w,
        PlaceIdea {
            chapter,
            idea,
            position: 0,
        },
    );
    let other = w.create("二/a.md", "其他").unwrap();
    assert!(w
        .change(
            other.id,
            vec![PlaceIdea {
                chapter,
                idea,
                position: 3
            }]
        )
        .is_err());
    w.rename(a.id, "一/b.md").unwrap();
    drop(w);
    let mut w = Workspace::load(dir.path()).unwrap();
    let b = w.open("一/b.md").unwrap();
    assert_eq!((b.id, b.text), (a.id, a.text));
    assert!(!w.root.join("一/a.md").exists());
    assert_eq!(fs::read(w.root.join("一/image.png")).unwrap(), b"image");
    let c = w.context(b.id).unwrap();
    assert_eq!(c.sources[0].id, source);
    assert_eq!(c.highlights[0].id, highlight);
    assert_eq!(c.ideas[0].highlight, Some(highlight));
    assert_eq!(c.chapters[0].id, chapter);
    assert_eq!(c.items[0].idea, Some(idea));
    assert_eq!(c.items[1].message, Some(message));
    assert_eq!(c.messages[0].discussion, discussion);
    assert_eq!(c.discussions[0].id, discussion);
    assert!(w.context(other.id).unwrap().items.is_empty());
}

#[test]
fn batch_failure_and_crashed_writer_roll_back() {
    const CHILD: &str = "SIXU_PHASE2_CRASH_FIXTURE";
    if let Some(path) = std::env::var_os(CHILD) {
        let mut w = Workspace::load(Path::new(&path)).unwrap();
        let tx = w.transaction().unwrap();
        tx.execute("INSERT INTO source(content) VALUES('partial')", [])
            .unwrap();
        std::process::exit(73);
    }
    let dir = tempdir().unwrap();
    let mut w = Workspace::load(dir.path()).unwrap();
    let a = w.create("a.md", "").unwrap();
    assert!(w
        .change(
            a.id,
            vec![
                Source {
                    content: "临时".into(),
                    origin: None
                },
                LinkDiscussion { discussion: 8123 }
            ]
        )
        .is_err());
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "workspace::tests::batch_failure_and_crashed_writer_roll_back",
        ])
        .env(CHILD, dir.path())
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(73));
    for table in ["source", "article_source"] {
        let n: i64 =
            w.db.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
                .unwrap();
        assert_eq!(n, 0);
    }
}

#[test]
fn interrupted_moves_resume_from_each_filesystem_boundary() {
    for boundary in 0..3 {
        let dir = tempdir().unwrap();
        let mut w = Workspace::load(dir.path()).unwrap();
        let a = w.create("原.md", "资料").unwrap();
        let old = w.root.join("原.md");
        let new = w.root.join("新.md");
        w.db.execute(
            "INSERT INTO pending_move VALUES(?,?,?,?,?)",
            params![
                a.id,
                "原.md",
                "新.md",
                "新.md",
                file_identity(&old).unwrap()
            ],
        )
        .unwrap();
        if boundary >= 1 {
            fs::hard_link(&old, &new).unwrap();
        }
        if boundary == 2 {
            fs::remove_file(&old).unwrap();
        }
        drop(w);
        let mut w = Workspace::load(dir.path()).unwrap();
        assert_eq!(w.open("新.md").unwrap().id, a.id);
        assert!(!old.exists());
    }
}

#[test]
fn invalid_paths_and_racing_saves() {
    let dir = tempdir().unwrap();
    let mut w = Workspace::load(dir.path()).unwrap();
    for path in [
        "../outside.md",
        "/a.md",
        "d:/a.md",
        "CON.md",
        "folder/a.md:stream",
        "a.txt",
        "folder//a.md",
    ] {
        assert!(w.create(path, "").is_err(), "{path}");
    }
    let a = w.create("a.md", "原文").unwrap();
    let barrier = std::sync::Barrier::new(2);
    std::thread::scope(|scope| {
        let handles: Vec<_> = ["稿一", "稿二"]
            .into_iter()
            .map(|text| {
                scope.spawn(|| {
                    let mut w = Workspace::load(dir.path()).unwrap();
                    barrier.wait();
                    w.save(a.id, &a.version, text)
                })
            })
            .collect();
        let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
        assert_eq!(
            results
                .iter()
                .filter(|r| matches!(r, Err(Error::Conflict)))
                .count(),
            1
        );
    });
}

#[cfg(windows)]
#[test]
fn replacement_race_keeps_displaced_external_bytes() {
    let dir = tempdir().unwrap();
    let file = dir.path().join("a.md");
    fs::write(&file, "外部版本").unwrap();
    let stage = staged(&file, b"mine").unwrap();
    let result = replace_checked(stage, &file, b"expected").unwrap_err();
    let backup = fs::read_dir(dir.path())
        .unwrap()
        .filter_map(|p| p.ok())
        .map(|p| p.path().join("previous.md"))
        .find(|p| p.is_file())
        .unwrap();
    assert_eq!(fs::read_to_string(&backup).unwrap(), "外部版本");
    assert!(result.to_string().contains(&backup.display().to_string()));
}

#[test]
fn phase_two_database_keeps_existing_chapter_items_after_upgrade() {
    let dir = tempdir().unwrap();
    let db = Connection::open(dir.path().join("writing.sqlite3")).unwrap();
    db.execute_batch(include_str!("writing.sql")).unwrap();
    db.execute_batch(
        "INSERT INTO article VALUES(1,'a.md','a.md');
        INSERT INTO chapter VALUES(2,1,'章',0);
        INSERT INTO idea(id,article,text) VALUES(7,1,'来源');
        INSERT INTO chapter_item(id,article,chapter,position,idea) VALUES(9,1,2,0,7);",
    )
    .unwrap();
    drop(db);
    let mut w = Workspace::load(dir.path()).unwrap();
    let context = w.context(1).unwrap();
    assert_eq!(context.items[0].id, 9);
    assert_eq!(context.items[0].idea, Some(7));
    assert!(context.items[0].source.is_none());
}

#[test]
fn reorder_swaps_and_rolls_back_entire_batch() {
    let tmp = tempdir().unwrap();
    let mut w = Workspace::load(tmp.path()).unwrap();
    let a = w.create("a.md", "").unwrap().id;
    let ids = w
        .change(
            a,
            vec![
                Chapter {
                    title: "a".into(),
                    position: 0,
                },
                Chapter {
                    title: "b".into(),
                    position: 1,
                },
            ],
        )
        .unwrap();
    let chapter = ids[0];
    let idea = w
        .change(
            a,
            vec![Idea {
                text: "x".into(),
                source: None,
                highlight: None,
            }],
        )
        .unwrap()[0];
    let items = w
        .change(
            a,
            vec![
                PlaceIdea {
                    chapter,
                    idea,
                    position: 0,
                },
                PlaceIdea {
                    chapter,
                    idea,
                    position: 1,
                },
            ],
        )
        .unwrap();
    let rev = |v: &[i64]| v.iter().copied().rev().collect();
    w.change(
        a,
        vec![
            ReorderChapters { ids: rev(&ids) },
            ReorderItems {
                chapter,
                ids: rev(&items),
            },
        ],
    )
    .unwrap();
    assert!(w
        .change(
            a,
            vec![
                ReorderItems {
                    chapter,
                    ids: items.clone()
                },
                ReorderChapters {
                    ids: vec![chapter, chapter]
                }
            ]
        )
        .is_err());
    let ctx = w.context(a).unwrap();
    assert_eq!(
        ctx.items.iter().map(|r| r.id).collect::<Vec<_>>(),
        rev(&items)
    );
    assert_eq!(
        ctx.chapters.iter().map(|r| r.id).collect::<Vec<_>>(),
        rev(&ids)
    );
}

#[test]
fn listing_includes_unregistered_files_without_registering_them() {
    let dir = tempdir().unwrap();
    let mut w = Workspace::load(dir.path()).unwrap();
    let article = w.create("folder/a.md", "").unwrap();
    fs::write(w.root.join("folder/b.MARKDOWN"), "external").unwrap();
    fs::write(w.root.join("folder/c.png"), []).unwrap();
    let entries = w.list().unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(
        (&entries[0].path, entries[0].id),
        (&article.path, Some(article.id))
    );
    assert_eq!(entries[1].path, "folder/b.MARKDOWN");
    assert_eq!(entries[1].id, None);
    assert!(entries[1].modified_ms > 0);
    assert_eq!(
        w.db.query_row("SELECT count(*) FROM article", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
}

#[test]
fn discussion_projection_preserves_legacy_ids_and_article_scope() {
    let dir = tempdir().unwrap();
    let mut w = Workspace::load(dir.path()).unwrap();
    let a = w.create("a.md", "").unwrap().id;
    let b = w.create("b.md", "").unwrap().id;
    let d = w
        .change(
            a,
            vec![Discussion {
                title: "thread".into(),
            }],
        )
        .unwrap()[0];
    let m = w
        .change(
            a,
            vec![Message {
                discussion: d,
                role: "user".into(),
                body: "hello".into(),
            }],
        )
        .unwrap()[0];
    let current = serde_json::to_value(w.context(a).unwrap()).unwrap();
    for key in ["discussions", "messages"] {
        assert_eq!(
            current[key][0].get("legacy_sync_id"),
            Some(&serde_json::Value::Null)
        );
    }
    w.db.execute(
        "UPDATE discussion SET legacy_sync_id='old-thread' WHERE id=?",
        [d],
    )
    .unwrap();
    w.db.execute(
        "UPDATE message SET legacy_sync_id='old-turn' WHERE id=?",
        [m],
    )
    .unwrap();
    let full = serde_json::to_value(w.context(a).unwrap()).unwrap();
    let narrow = serde_json::to_value(w.discussions(a).unwrap()).unwrap();
    assert_eq!(full["discussions"][0]["legacy_sync_id"], "old-thread");
    assert_eq!(full["messages"][0]["legacy_sync_id"], "old-turn");
    assert_eq!(
        narrow,
        serde_json::json!({"discussions":full["discussions"],"messages":full["messages"]})
    );
    assert_eq!(
        serde_json::to_value(w.discussions(b).unwrap()).unwrap(),
        serde_json::json!({"discussions":[],"messages":[]})
    );
    assert!(w.discussions(-1).is_err());
}
