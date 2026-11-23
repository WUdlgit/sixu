use crate::workspace::{Error, Workspace};
use rusqlite::params;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Change {
    DeleteIdea {
        idea: i64,
    },
    DeleteItem {
        item: i64,
    },
    EditIdea {
        idea: i64,
        text: String,
    },
    RenameChapter {
        chapter: i64,
        title: String,
    },
    ReorderChapters {
        ids: Vec<i64>,
    },
    ReorderItems {
        chapter: i64,
        ids: Vec<i64>,
    },
    Source {
        content: String,
        origin: Option<String>,
    },
    LinkSource {
        source: i64,
    },
    Highlight {
        source: i64,
        start: u32,
        end: u32,
        quote: String,
    },
    Idea {
        text: String,
        source: Option<i64>,
        highlight: Option<i64>,
    },
    Chapter {
        title: String,
        position: u32,
    },
    Discussion {
        title: String,
    },
    LinkDiscussion {
        discussion: i64,
    },
    Message {
        discussion: i64,
        role: String,
        body: String,
    },
    PlaceIdea {
        chapter: i64,
        idea: i64,
        position: u32,
    },
    PlaceMessage {
        chapter: i64,
        discussion: i64,
        message: i64,
        position: u32,
    },
}

#[derive(Serialize, Debug)]
pub struct Record {
    pub id: i64,
    #[serde(flatten)]
    pub fields: std::collections::BTreeMap<String, serde_json::Value>,
}
#[derive(Serialize, Debug)]
pub struct Context {
    pub sources: Vec<Record>,
    pub highlights: Vec<Record>,
    pub ideas: Vec<Record>,
    pub chapters: Vec<Record>,
    pub discussions: Vec<Record>,
    pub messages: Vec<Record>,
    pub items: Vec<Record>,
}
fn changed(rows: usize, id: i64) -> Result<i64, Error> {
    if rows == 1 {
        Ok(id)
    } else {
        Err(Error::Invalid("记录不属于本文".into()))
    }
}
// Park rows at unused negative positions before assigning their final slots.
fn reorder(
    tx: &rusqlite::Transaction,
    table: &str,
    parent: &str,
    owner: i64,
    ids: &[i64],
) -> Result<(), Error> {
    use std::collections::HashSet;
    let mut stmt = tx.prepare(&format!("SELECT id,position FROM {table} WHERE {parent}=?"))?;
    let rows = stmt
        .query_map([owner], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    let expected: HashSet<_> = rows.iter().map(|r| r.0).collect();
    if ids.len() != rows.len() || expected != ids.iter().copied().collect() {
        return Err(Error::Invalid("顺序必须完整且无重复".into()));
    }
    let occupied: HashSet<_> = rows.iter().map(|r| r.1).collect();
    let mut temporary = (i64::MIN..0).filter(|p| !occupied.contains(p));
    let mut update = tx.prepare(&format!("UPDATE {table} SET position=? WHERE id=?"))?;
    for id in ids {
        update.execute(params![
            temporary
                .next()
                .ok_or_else(|| Error::Invalid("无临时位置".into()))?,
            id
        ])?;
    }
    for (pos, id) in ids.iter().enumerate() {
        update.execute(params![pos as i64, id])?;
    }
    Ok(())
}
impl Workspace {
    pub fn change(&mut self, article: i64, changes: Vec<Change>) -> Result<Vec<i64>, Error> {
        let tx = self.transaction()?;
        tx.query_row("SELECT id FROM article WHERE id=?", [article], |_| Ok(()))?;
        let mut ids = Vec::new();
        for change in changes {
            use Change::*;
            let id = match change {
                DeleteIdea { idea } => {
                    tx.execute("DELETE FROM chapter_item WHERE article=? AND idea=? AND message IS NULL AND source IS NULL AND passage IS NULL",[article,idea])?;
                    tx.execute(
                        "UPDATE chapter_item SET idea=NULL WHERE article=? AND idea=?",
                        [article, idea],
                    )?;
                    changed(
                        tx.execute("DELETE FROM idea WHERE article=? AND id=?", [article, idea])?,
                        idea,
                    )?
                }
                DeleteItem { item } => changed(
                    tx.execute(
                        "DELETE FROM chapter_item WHERE article=? AND id=?",
                        [article, item],
                    )?,
                    item,
                )?,
                EditIdea { idea, text } => changed(
                    tx.execute(
                        "UPDATE idea SET text=? WHERE article=? AND id=?",
                        params![text, article, idea],
                    )?,
                    idea,
                )?,
                RenameChapter { chapter, title } => changed(
                    tx.execute(
                        "UPDATE chapter SET title=? WHERE article=? AND id=?",
                        params![title, article, chapter],
                    )?,
                    chapter,
                )?,
                ReorderChapters { ids } => {
                    reorder(&tx, "chapter", "article", article, &ids)?;
                    article
                }
                ReorderItems { chapter, ids } => {
                    tx.query_row(
                        "SELECT id FROM chapter WHERE article=? AND id=?",
                        [article, chapter],
                        |_| Ok(()),
                    )?;
                    reorder(&tx, "chapter_item", "chapter", chapter, &ids)?;
                    chapter
                }
                Source { content, origin } => {
                    tx.execute(
                        "INSERT INTO source(content,origin) VALUES(?,?)",
                        params![content, origin],
                    )?;
                    let id = tx.last_insert_rowid();
                    tx.execute("INSERT INTO article_source VALUES(?,?)", [article, id])?;
                    id
                }
                LinkSource { source } => {
                    tx.execute(
                        "INSERT INTO article_source VALUES(?,?) ON CONFLICT DO NOTHING",
                        [article, source],
                    )?;
                    source
                }
                Highlight {
                    source,
                    start,
                    end,
                    quote,
                } => {
                    let content:String=tx.query_row("SELECT content FROM source JOIN article_source ON source.id=article_source.source WHERE article=? AND id=?", [article,source],|r|r.get(0))?;
                    let utf16: Vec<_> = content.encode_utf16().collect();
                    if start >= end
                        || utf16.get(start as usize..end as usize)
                            != Some(quote.encode_utf16().collect::<Vec<_>>().as_slice())
                    {
                        return Err(Error::Invalid("高亮引文与 UTF-16 选区不一致".into()));
                    }
                    tx.execute(
                        "INSERT INTO highlight(source,start_utf16,end_utf16,quote) VALUES(?,?,?,?)",
                        params![source, start, end, quote],
                    )?;
                    tx.last_insert_rowid()
                }
                Idea {
                    text,
                    source,
                    highlight,
                } => {
                    tx.execute(
                        "INSERT INTO idea(article,text,source,highlight) VALUES(?,?,?,?)",
                        params![article, text, source, highlight],
                    )?;
                    tx.last_insert_rowid()
                }
                Chapter { title, position } => {
                    tx.execute(
                        "INSERT INTO chapter(article,title,position) VALUES(?,?,?)",
                        params![article, title, position],
                    )?;
                    tx.last_insert_rowid()
                }
                Discussion { title } => {
                    tx.execute("INSERT INTO discussion(title) VALUES(?)", [title])?;
                    let id = tx.last_insert_rowid();
                    tx.execute("INSERT INTO article_discussion VALUES(?,?)", [article, id])?;
                    id
                }
                LinkDiscussion { discussion } => {
                    tx.execute(
                        "INSERT INTO article_discussion VALUES(?,?) ON CONFLICT DO NOTHING",
                        [article, discussion],
                    )?;
                    discussion
                }
                Message {
                    discussion,
                    role,
                    body,
                } => {
                    let n=tx.execute("INSERT INTO message(discussion,role,body) SELECT discussion,?,? FROM article_discussion WHERE article=? AND discussion=?",params![role,body,article,discussion])?;
                    if n != 1 {
                        return Err(Error::Invalid("讨论未关联本文".into()));
                    }
                    tx.last_insert_rowid()
                }
                PlaceIdea {
                    chapter,
                    idea,
                    position,
                } => {
                    tx.execute(
                        "INSERT INTO chapter_item(article,chapter,idea,position) VALUES(?,?,?,?)",
                        params![article, chapter, idea, position],
                    )?;
                    tx.last_insert_rowid()
                }
                PlaceMessage {
                    chapter,
                    discussion,
                    message,
                    position,
                } => {
                    tx.execute("INSERT INTO chapter_item(article,chapter,discussion,message,position) VALUES(?,?,?,?,?)",params![article,chapter,discussion,message,position])?;
                    tx.last_insert_rowid()
                }
            };
            ids.push(id);
        }
        tx.commit()?;
        Ok(ids)
    }
    pub fn context(&mut self, article: i64) -> Result<Context, Error> {
        let tx = self.transaction()?;
        tx.query_row("SELECT id FROM article WHERE id=?", [article], |_| Ok(()))?;
        fn rows(
            tx: &rusqlite::Transaction,
            article: i64,
            sql: &str,
        ) -> rusqlite::Result<Vec<Record>> {
            let mut stmt = tx.prepare(sql)?;
            let names: Vec<String> = stmt.column_names().into_iter().map(str::to_owned).collect();
            let result = stmt
                .query_map([article], |r| {
                    use rusqlite::types::ValueRef;
                    let mut fields = std::collections::BTreeMap::new();
                    for (col, name) in names.iter().enumerate().skip(1) {
                        fields.insert(
                            name.clone(),
                            match r.get_ref(col)? {
                                ValueRef::Null => serde_json::Value::Null,
                                ValueRef::Integer(i) => i.into(),
                                _ => r.get::<_, String>(col)?.into(),
                            },
                        );
                    }
                    Ok(Record {
                        id: r.get(0)?,
                        fields,
                    })
                })?
                .collect();
            result
        }
        Ok(Context{
            sources:rows(&tx,article,"SELECT id,content,origin FROM source JOIN article_source ON source.id=article_source.source WHERE article=? ORDER BY id")?,
            highlights:rows(&tx,article,"SELECT id,h.source,start_utf16,end_utf16,quote FROM highlight h JOIN article_source a ON h.source=a.source WHERE article=? ORDER BY id")?,
            ideas:rows(&tx,article,"SELECT id,text,source,highlight FROM idea WHERE article=? ORDER BY id")?,
            chapters:rows(&tx,article,"SELECT id,title,position FROM chapter WHERE article=? ORDER BY position")?,
            discussions:rows(&tx,article,"SELECT id,title,legacy_sync_id FROM discussion JOIN article_discussion ON id=discussion WHERE article=? ORDER BY id")?,
            messages:rows(&tx,article,"SELECT id,m.discussion,role,body,legacy_sync_id FROM message m JOIN article_discussion a ON m.discussion=a.discussion WHERE article=? ORDER BY id")?,
            items:rows(&tx,article,"SELECT id,chapter,position,idea,discussion,message,source,passage FROM chapter_item WHERE article=? ORDER BY chapter,position")?,
        })
    }
}
