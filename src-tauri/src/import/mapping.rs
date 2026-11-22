use super::{fail, norm, Report, Result};
use rusqlite::{params, params_from_iter, types::Value, Connection, Transaction};
use std::collections::BTreeSet;
fn ident(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}
fn ordinary(c: &Connection, name: &str) -> Result<bool> {
    Ok(c.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_list WHERE schema='main' AND type='table' AND name=?)",[name],|r|r.get(0))?)
}
pub fn workspace_keys(c: &Connection) -> Result<Vec<String>> {
    let mut keys = BTreeSet::new();
    for table in ["sixu_writing_projects", "sixu_collection_sources"] {
        if ordinary(c, table)? && columns(c, table)?.iter().any(|s| s == "workspaceKey") {
            let mut st = c.prepare(&format!(
                "SELECT DISTINCT workspaceKey FROM {}",
                ident(table)
            ))?;
            for k in st.query_map([], |r| r.get::<_, String>(0))? {
                keys.insert(norm(&k?));
            }
        }
    }
    Ok(keys.into_iter().collect())
}
fn columns(c: &Connection, t: &str) -> Result<Vec<String>> {
    let mut st = c.prepare("SELECT name FROM pragma_table_info(?) ORDER BY cid")?;
    let cols = st
        .query_map([t], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(cols)
}
// Only regular tables and explicitly named fields enter the new application's query model.
// Each imported table also has a passive row payload for fields absent from the new core.
const TABLES: &[(&str, &str, &str)] = &[
    (
        "sixu_writing_projects",
        "p",
        "id workspaceKey documentPath goal audience outline stage updatedAt",
    ),
    ("marks", "s", "id sourceId content url deleted tagId"),
    (
        "sixu_writing_sources",
        "link",
        "projectId sourceId linkedAt",
    ),
    (
        "sixu_collection_sources",
        "collection",
        "workspaceKey collectionPath sourceId linkedAt",
    ),
    (
        "sixu_source_highlights",
        "h",
        "id mark_id start_offset end_offset quote",
    ),
    ("sixu_chapters", "c", "id projectId title position"),
    (
        "sixu_idea_cards",
        "i",
        "id article_id mark_id highlight_id message_id content item_id",
    ),
    (
        "sixu_chapter_items",
        "entry",
        "id chapterId sourceId messageSyncId conversationSyncId passage",
    ),
    ("conversations", "d", "id syncId title"),
    ("chats", "m", "id conversationId syncId role content"),
    (
        "sixu_writing_conversations",
        "dl",
        "projectId conversationSyncId",
    ),
    (
        "sixu_article_revisions",
        "rev",
        "id projectId content label createdAt",
    ),
    ("sixu_excerpt_origins", "origin", "excerptId originalId"),
    ("sixu_excerpt_offsets", "offsets", "excerptId startOffset"),
    (
        "sixu_highlight_excerpts",
        "adopt",
        "projectId highlightId excerptId",
    ),
    (
        "sixu_resume_notes",
        "resume",
        "projectId question supporting opposing discussion",
    ),
    (
        "sixu_resume_messages",
        "resume_msg",
        "projectId messageSyncId",
    ),
    ("tags", "tag", "id"),
    ("record_tag_metadata", "tagmeta", "markId tagIds"),
];
fn stage(old: &Connection, tx: &Transaction, report: &mut Report) -> Result<()> {
    tx.execute_batch("CREATE TABLE import_record(kind TEXT NOT NULL,old_row INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(kind,old_row));")?;
    for &(table, alias, fields) in TABLES {
        let fields: Vec<_> = fields.split_whitespace().collect();
        tx.execute_batch(&format!(
            "CREATE TEMP TABLE {}(k INTEGER PRIMARY KEY,{})",
            ident(alias),
            fields
                .iter()
                .map(|s| ident(s))
                .collect::<Vec<_>>()
                .join(",")
        ))?;
        if !ordinary(old, table)? {
            continue;
        }
        let cols = columns(old, table)?;
        let missing: Vec<_> = fields
            .iter()
            .filter(|f| !cols.iter().any(|c| c == **f))
            .map(|s| s.to_string())
            .collect();
        if !missing.is_empty() {
            report.missing_columns.insert(table.into(), missing);
        }
        let extras: Vec<_> = cols
            .iter()
            .filter(|s| !fields.contains(&s.as_str()))
            .cloned()
            .collect();
        if !extras.is_empty() {
            report.archived_fields.insert(table.into(), extras);
        }
        let mut read = old.prepare(&format!(
            "SELECT rowid,* FROM {} ORDER BY rowid",
            ident(table)
        ))?;
        let mut write = tx.prepare(&format!(
            "INSERT INTO {} VALUES({})",
            ident(alias),
            vec!["?"; fields.len() + 1].join(",")
        ))?;
        let mut rows = read.query([])?;
        while let Some(row) = rows.next()? {
            let key: i64 = row.get(0)?;
            let mut payload = serde_json::Map::new();
            for (j, col) in cols.iter().enumerate() {
                let value: Value = row.get(j + 1)?;
                let json = match value {
                    Value::Null => serde_json::Value::Null,
                    Value::Integer(v) => v.into(),
                    Value::Real(v) => v.into(),
                    Value::Text(v) => v.into(),
                    Value::Blob(v) => serde_json::json!({"bytes":v}),
                };
                payload.insert(col.clone(), json);
            }
            tx.execute(
                "INSERT INTO import_record VALUES(?,?,?)",
                params![table, key, serde_json::to_string(&payload)?],
            )?;
            let mut values = vec![Value::Integer(key)];
            for col in &fields {
                values.push(match cols.iter().position(|s| s == col) {
                    Some(j) => row.get(j + 1)?,
                    None => Value::Null,
                });
            }
            write.execute(params_from_iter(values))?;
        }
    }
    let mut tables=old.prepare("SELECT name FROM pragma_table_list WHERE schema='main' AND type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")?;
    for row in tables.query_map([], |r| r.get::<_, String>(0))? {
        let name = row?;
        if !TABLES.iter().any(|(s, _, _)| s == &name) {
            let count =
                old.query_row(&format!("SELECT count(*) FROM {}", ident(&name)), [], |r| {
                    r.get(0)
                })?;
            report.archived_tables.insert(name, count);
        }
    }
    Ok(())
}
// Compare complete multisets in both directions, including values, nulls and duplicate multiplicity.
fn project(
    tx: &Transaction,
    report: &mut Report,
    target: &str,
    cols: &str,
    select: &str,
) -> Result<()> {
    tx.execute_batch(&format!("CREATE TEMP TABLE expected AS {select}; INSERT INTO {target}({cols}) SELECT * FROM expected;"))?;
    let n = cols.split(',').count();
    let positions = (1..=n).map(|v| v.to_string()).collect::<Vec<_>>().join(",");
    let a = format!("SELECT *,count(*) FROM expected GROUP BY {positions}");
    let b = format!("SELECT {cols},count(*) FROM {target} GROUP BY {positions}");
    for (left, right) in [(&a, &b), (&b, &a)] {
        if tx.query_row(&format!("SELECT EXISTS({left} EXCEPT {right})"), [], |r| {
            r.get::<_, bool>(0)
        })? {
            return fail(&format!("{target} 字段或关系对账不一致"));
        }
    }
    let count = tx.query_row("SELECT count(*) FROM expected", [], |r| r.get(0))?;
    report.mapped.insert(target.into(), count);
    tx.execute_batch("DROP TABLE expected")?;
    Ok(())
}
pub fn convert(old: &mut Connection, tx: &Transaction, report: &mut Report) -> Result<()> {
    stage(old, tx, report)?;
    tx.execute_batch("CREATE TEMP TABLE file_list(path TEXT,key TEXT PRIMARY KEY);
 CREATE TEMP TABLE chosen(key TEXT);
 CREATE TABLE import_project(article INTEGER PRIMARY KEY REFERENCES article,legacy_id TEXT UNIQUE,goal TEXT,audience TEXT,outline TEXT,stage TEXT,updated INTEGER);
 CREATE TABLE import_revision(id INTEGER PRIMARY KEY,article INTEGER REFERENCES article,content TEXT,label TEXT,created INTEGER);
 CREATE TABLE import_origin(excerpt INTEGER PRIMARY KEY REFERENCES source,original INTEGER REFERENCES source);
 CREATE TABLE import_offset(excerpt INTEGER PRIMARY KEY REFERENCES source,start INTEGER);
 CREATE TABLE import_adoption(article INTEGER REFERENCES article,highlight INTEGER REFERENCES highlight,excerpt INTEGER REFERENCES source,PRIMARY KEY(article,highlight));
 CREATE TABLE import_unassigned_idea(id INTEGER PRIMARY KEY,old_id TEXT UNIQUE,content TEXT,source INTEGER REFERENCES source,highlight INTEGER REFERENCES highlight,message INTEGER REFERENCES message);
 CREATE TABLE import_card_origin(idea INTEGER PRIMARY KEY REFERENCES idea,message INTEGER REFERENCES message);
 CREATE TABLE import_resume(article INTEGER PRIMARY KEY REFERENCES article,question TEXT,supporting TEXT,opposing TEXT,discussion TEXT);
 CREATE TABLE import_resume_message(article INTEGER REFERENCES article,message INTEGER REFERENCES message);
 CREATE TABLE import_source_identity(source INTEGER PRIMARY KEY REFERENCES source,legacy_key TEXT UNIQUE);
 CREATE TABLE import_link(article INTEGER REFERENCES article,source INTEGER REFERENCES source,scope TEXT,owner TEXT,linked INTEGER);
 CREATE TABLE import_key(kind TEXT,old_key TEXT,new_id INTEGER,PRIMARY KEY(kind,old_key));")?;
    tx.execute("INSERT INTO chosen VALUES(?)", [&report.workspace_key])?;
    for (path, hash) in &report.files {
        if hash != "directory"
            && path.rsplit_once('.').is_some_and(|(_, ext)| {
                ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown")
            })
        {
            tx.execute(
                "INSERT INTO file_list VALUES(?,?)",
                params![path, path.to_lowercase()],
            )?;
        }
    }
    // Normalize in Rust so non-ASCII case folding matches the stage-2 file API.
    for (table, column) in [
        ("p", "workspaceKey"),
        ("p", "documentPath"),
        ("collection", "workspaceKey"),
        ("collection", "collectionPath"),
    ] {
        let mut st = tx.prepare(&format!(
            "SELECT k,{column} FROM {table} WHERE {column} IS NOT NULL"
        ))?;
        let rows = st
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (k, v) in rows {
            tx.execute(
                &format!("UPDATE {table} SET {column}=? WHERE k=?"),
                params![norm(&v), k],
            )?;
        }
    }
    let mut put = |t: &str, c: &str, q: &str| project(tx, report, t, c, q);
    put(
        "article",
        "id,path,path_key",
        "SELECT row_number() OVER(ORDER BY key),path,key FROM file_list",
    )?;
    put("import_project","article,legacy_id,goal,audience,outline,stage,updated","SELECT a.id,p.id,goal,audience,outline,stage,updatedAt FROM p JOIN article a ON a.path_key=p.documentPath JOIN chosen ON chosen.key=p.workspaceKey")?;
    put(
        "source",
        "id,content,origin",
        "SELECT id,coalesce(content,''),url FROM s WHERE coalesce(deleted,0)=0",
    )?;
    put(
        "import_source_identity",
        "source,legacy_key",
        "SELECT id,sourceId FROM s JOIN source USING(id)",
    )?;
    put("highlight","id,source,start_utf16,end_utf16,quote","SELECT h.k,s.id,start_offset,end_offset,quote FROM h JOIN source s ON s.id=mark_id WHERE start_offset>=0 AND end_offset>start_offset AND quote IS NOT NULL")?;
    put(
        "discussion",
        "id,title,legacy_sync_id",
        "SELECT id,coalesce(title,''),nullif(syncId,'') FROM d",
    )?;
    put("message","id,discussion,role,body,legacy_sync_id","SELECT m.id,d.id,coalesce(role,''),coalesce(content,''),nullif(m.syncId,'') FROM m JOIN discussion d ON d.id=conversationId")?;
    put("chapter","id,article,title,position","SELECT c.k,p.article,c.title,row_number() OVER(PARTITION BY p.article ORDER BY c.position,c.k)-1 FROM c JOIN import_project p ON p.legacy_id=c.projectId")?;
    put("import_link","article,source,scope,owner,linked","SELECT p.article,s.source,'article',p.legacy_id,l.linkedAt FROM link l JOIN import_project p ON p.legacy_id=l.projectId JOIN import_source_identity s ON s.legacy_key=l.sourceId UNION ALL SELECT a.id,s.source,'collection',l.collectionPath,l.linkedAt FROM collection l JOIN chosen ON chosen.key=l.workspaceKey JOIN article a ON l.collectionPath='' OR substr(a.path_key,1,length(l.collectionPath)+1)=l.collectionPath||'/' JOIN import_source_identity s ON s.legacy_key=l.sourceId")?;
    put("article_source","article,source","SELECT article,source FROM import_link UNION SELECT p.article,s.id FROM i JOIN import_project p ON p.legacy_id=i.article_id JOIN source s ON s.id=i.mark_id UNION SELECT p.article,h.mark_id FROM i JOIN import_project p ON p.legacy_id=i.article_id JOIN h ON h.id=i.highlight_id JOIN highlight hh ON hh.id=h.k")?;
    put("idea","id,article,text,source,highlight","SELECT i.k,p.article,i.content,coalesce(i.mark_id,hh.source),hh.id FROM i JOIN import_project p ON p.legacy_id=i.article_id LEFT JOIN h ON h.id=i.highlight_id LEFT JOIN highlight hh ON hh.id=h.k WHERE (i.mark_id IS NULL OR EXISTS(SELECT 1 FROM source WHERE id=i.mark_id)) AND (i.highlight_id IS NULL OR hh.id IS NOT NULL) AND (hh.id IS NULL OR i.mark_id IS NULL OR hh.source=i.mark_id)")?;
    put("import_unassigned_idea","id,old_id,content,source,highlight,message","SELECT i.k,i.id,i.content,coalesce(s.id,hh.source),hh.id,m.id FROM i LEFT JOIN source s ON s.id=i.mark_id LEFT JOIN h ON h.id=i.highlight_id LEFT JOIN highlight hh ON hh.id=h.k LEFT JOIN message m ON m.id=i.message_id WHERE i.article_id IS NULL AND (i.mark_id IS NULL OR s.id IS NOT NULL) AND (i.highlight_id IS NULL OR hh.id IS NOT NULL) AND (i.message_id IS NULL OR m.id IS NOT NULL) AND (hh.id IS NULL OR s.id IS NULL OR hh.source=s.id)")?;
    put(
        "import_card_origin",
        "idea,message",
        "SELECT idea.id,m.id FROM i JOIN idea ON idea.id=i.k JOIN message m ON m.id=i.message_id",
    )?;
    put("article_discussion","article,discussion","SELECT p.article,d.id FROM dl JOIN import_project p ON p.legacy_id=dl.projectId JOIN discussion d ON d.legacy_sync_id=dl.conversationSyncId UNION SELECT ch.article,d.id FROM entry e JOIN c ON c.id=e.chapterId JOIN chapter ch ON ch.id=c.k JOIN discussion d ON d.legacy_sync_id=e.conversationSyncId JOIN message m ON m.legacy_sync_id=e.messageSyncId AND m.discussion=d.id")?;
    put("chapter_item","id,article,chapter,position,idea,discussion,message,source,passage","SELECT e.id,ch.article,ch.id,row_number() OVER(PARTITION BY ch.id ORDER BY e.id)-1,card.id,m.discussion,m.id,s.source,e.passage FROM entry e JOIN c ON c.id=e.chapterId JOIN chapter ch ON ch.id=c.k LEFT JOIN i ON i.item_id=e.id LEFT JOIN idea card ON card.id=i.k AND card.article=ch.article LEFT JOIN discussion d ON d.legacy_sync_id=e.conversationSyncId LEFT JOIN message m ON m.legacy_sync_id=e.messageSyncId AND m.discussion=d.id LEFT JOIN import_source_identity s ON s.legacy_key=e.sourceId WHERE (card.id IS NOT NULL OR m.id IS NOT NULL OR s.source IS NOT NULL OR e.passage IS NOT NULL) AND (e.messageSyncId IS NULL OR m.id IS NOT NULL) AND (e.sourceId IS NULL OR s.source IS NOT NULL)")?;
    put("import_revision","id,article,content,label,created","SELECT r.id,p.article,r.content,r.label,r.createdAt FROM rev r JOIN import_project p ON p.legacy_id=r.projectId")?;
    put("import_origin","excerpt,original","SELECT a.source,b.source FROM origin o JOIN import_source_identity a ON a.legacy_key=o.excerptId JOIN import_source_identity b ON b.legacy_key=o.originalId")?;
    put("import_offset","excerpt,start","SELECT a.source,o.startOffset FROM offsets o JOIN import_source_identity a ON a.legacy_key=o.excerptId")?;
    put("import_adoption","article,highlight,excerpt","SELECT p.article,hh.id,s.source FROM adopt a JOIN import_project p ON p.legacy_id=a.projectId JOIN h ON h.id=a.highlightId JOIN highlight hh ON hh.id=h.k JOIN import_source_identity s ON s.legacy_key=a.excerptId")?;
    put("import_resume","article,question,supporting,opposing,discussion","SELECT p.article,r.question,r.supporting,r.opposing,r.discussion FROM resume r JOIN import_project p ON p.legacy_id=r.projectId")?;
    put("import_resume_message","article,message","SELECT p.article,m.id FROM resume_msg r JOIN import_project p ON p.legacy_id=r.projectId JOIN message m ON m.legacy_sync_id=r.messageSyncId")?;
    put("import_key","kind,old_key,new_id","SELECT 'chapter',c.id,ch.id FROM c JOIN chapter ch ON ch.id=c.k UNION ALL SELECT 'highlight',h.id,a.id FROM h JOIN highlight a ON a.id=h.k UNION ALL SELECT 'idea',i.id,a.id FROM i JOIN idea a ON a.id=i.k")?;
    // Check unconverted input rows independently of target-row comparisons.
    for (name,sql) in [
 ("project","SELECT k FROM p WHERE id NOT IN(SELECT legacy_id FROM import_project)"),
 ("source link","SELECT l.k FROM link l WHERE NOT EXISTS(SELECT 1 FROM import_link x JOIN import_source_identity s ON x.source=s.source WHERE x.scope='article' AND x.owner=l.projectId AND s.legacy_key=l.sourceId)"),
 ("collection","SELECT k FROM collection WHERE workspaceKey<>(SELECT key FROM chosen) OR NOT EXISTS(SELECT 1 FROM import_source_identity s WHERE s.legacy_key=collection.sourceId)"),
 ("highlight","SELECT k FROM h WHERE k NOT IN(SELECT id FROM highlight)"),
 ("idea","SELECT k FROM i WHERE (k NOT IN(SELECT id FROM idea UNION ALL SELECT id FROM import_unassigned_idea)) OR (article_id IS NOT NULL AND message_id IS NOT NULL AND k NOT IN(SELECT idea FROM import_card_origin)) OR (item_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM chapter_item WHERE id=i.item_id AND idea=i.k))"),
 ("item discussion","SELECT e.k FROM entry e WHERE e.conversationSyncId IS NOT NULL AND NOT EXISTS(SELECT 1 FROM chapter_item t JOIN discussion d ON d.id=t.discussion WHERE t.id=e.id AND d.legacy_sync_id=e.conversationSyncId)"),
 ("chapter","SELECT k FROM c WHERE k NOT IN(SELECT id FROM chapter)"),
 ("chapter item","SELECT k FROM entry WHERE id NOT IN(SELECT id FROM chapter_item)"),
 ("message","SELECT k FROM m WHERE id NOT IN(SELECT id FROM message)"),
 ("discussion link","SELECT k FROM dl WHERE NOT EXISTS(SELECT 1 FROM article_discussion a JOIN discussion d ON d.id=a.discussion JOIN import_project p ON p.article=a.article WHERE d.legacy_sync_id=dl.conversationSyncId AND p.legacy_id=dl.projectId)"),
 ("revision","SELECT k FROM rev WHERE id NOT IN(SELECT id FROM import_revision)"),
 ("excerpt origin","SELECT k FROM origin WHERE NOT EXISTS(SELECT 1 FROM import_origin o JOIN import_source_identity a ON a.source=o.excerpt JOIN import_source_identity b ON b.source=o.original WHERE a.legacy_key=origin.excerptId AND b.legacy_key=origin.originalId)"),
 ("excerpt offset","SELECT k FROM offsets WHERE NOT EXISTS(SELECT 1 FROM import_source_identity WHERE legacy_key=offsets.excerptId)"),
 ("adoption","SELECT k FROM adopt WHERE NOT EXISTS(SELECT 1 FROM import_adoption a JOIN import_project p ON p.article=a.article JOIN h ON h.k=a.highlight JOIN import_source_identity s ON s.source=a.excerpt WHERE p.legacy_id=adopt.projectId AND h.id=adopt.highlightId AND s.legacy_key=adopt.excerptId)"),
 ("resume","SELECT k FROM resume WHERE NOT EXISTS(SELECT 1 FROM import_project WHERE legacy_id=resume.projectId)"),
 ("resume message","SELECT k FROM resume_msg WHERE NOT EXISTS(SELECT 1 FROM import_project WHERE legacy_id=resume_msg.projectId) OR NOT EXISTS(SELECT 1 FROM message WHERE legacy_sync_id=resume_msg.messageSyncId)")
 ]{
 let mut st=tx.prepare(sql)?;for key in st.query_map([],|r|r.get::<_,i64>(0))?{report.issues.push(format!("{name} row {}: 未能确定目标或归属；原记录已保全",key?));}
 }
    let mut anchors=tx.prepare("SELECT h.id,h.start_utf16,h.end_utf16,h.quote,s.content FROM highlight h JOIN source s ON s.id=h.source")?;
    let mut rows = anchors.query([])?;
    while let Some(r) = rows.next()? {
        let (id, start, end, quote, content): (i64, i64, i64, String, String) =
            (r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?);
        let text: Vec<_> = content.encode_utf16().collect();
        if text.get(start as usize..end as usize)
            != Some(quote.encode_utf16().collect::<Vec<_>>().as_slice())
        {
            report.issues.push(format!(
                "highlight row {id}: 引文与 UTF-16 偏移未匹配，保留原锚点待定位"
            ));
        }
    }
    Ok(())
}
