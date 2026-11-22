use crate::workspace::{Error, Workspace};
use rusqlite::params;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Change {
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
impl Workspace {
    pub fn change(&mut self, article: i64, changes: Vec<Change>) -> Result<Vec<i64>, Error> {
        let tx = self.transaction()?;
        tx.query_row("SELECT id FROM article WHERE id=?", [article], |_| Ok(()))?;
        let mut ids = Vec::new();
        for change in changes {
            use Change::*;
            let id = match change {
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
