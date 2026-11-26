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
pub struct SourceItem {
    pub id: i64,
    pub content: String,
    pub origin: Option<String>,
}
#[derive(Serialize, Debug)]
pub struct HighlightItem {
    pub id: i64,
    pub source: i64,
    pub start_utf16: i64,
    pub end_utf16: i64,
    pub quote: String,
}
#[derive(Serialize, Debug)]
pub struct IdeaItem {
    pub id: i64,
    pub text: String,
    pub source: Option<i64>,
    pub highlight: Option<i64>,
}
#[derive(Serialize, Debug)]
pub struct ChapterItem {
    pub id: i64,
    pub title: String,
    pub position: i64,
}
#[derive(Serialize, Debug)]
pub struct DiscussionItem {
    pub id: i64,
    pub title: String,
    pub legacy_sync_id: Option<String>,
}
#[derive(Serialize, Debug)]
pub struct MessageItem {
    pub id: i64,
    pub discussion: i64,
    pub role: String,
    pub body: String,
    pub legacy_sync_id: Option<String>,
}
#[derive(Serialize, Debug)]
pub struct ChapterEntry {
    pub id: i64,
    pub chapter: i64,
    pub position: i64,
    pub idea: Option<i64>,
    pub discussion: Option<i64>,
    pub message: Option<i64>,
    pub source: Option<i64>,
    pub passage: Option<String>,
}
#[derive(Serialize, Debug)]
pub struct Context {
    pub sources: Vec<SourceItem>,
    pub highlights: Vec<HighlightItem>,
    pub ideas: Vec<IdeaItem>,
    pub chapters: Vec<ChapterItem>,
    pub discussions: Vec<DiscussionItem>,
    pub messages: Vec<MessageItem>,
    pub items: Vec<ChapterEntry>,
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
fn query_list<T>(
    tx: &rusqlite::Transaction,
    article: i64,
    sql: &str,
    map: impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
) -> rusqlite::Result<Vec<T>> {
    let mut stmt = tx.prepare(sql)?;
    let result = stmt.query_map([article], map)?.collect();
    result
}
#[derive(Serialize)]
pub struct ArticleDiscussions {
    pub discussions: Vec<DiscussionItem>,
    pub messages: Vec<MessageItem>,
}

fn discussion_rows(tx: &rusqlite::Transaction, article: i64) -> Result<ArticleDiscussions, Error> {
    tx.query_row("SELECT id FROM article WHERE id=?", [article], |_| Ok(()))?;
    Ok(ArticleDiscussions {
            discussions: query_list(
                tx,
                article,
                "SELECT id,title,legacy_sync_id FROM discussion JOIN article_discussion ON id=discussion WHERE article=? ORDER BY id",
                |r| {
                    Ok(DiscussionItem {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        legacy_sync_id:r.get(2)?,
                    })
                },
            )?,
            messages: query_list(
                tx,
                article,
                "SELECT id,m.discussion,role,body,legacy_sync_id FROM message m JOIN article_discussion a ON m.discussion=a.discussion WHERE article=? ORDER BY id",
                |r| {
                    Ok(MessageItem {
                        id: r.get(0)?,
                        discussion: r.get(1)?,
                        role: r.get(2)?,
                        body: r.get(3)?,
                        legacy_sync_id:r.get(4)?,
                    })
                },
            )?,
    })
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
    pub fn discussions(&mut self, article: i64) -> Result<ArticleDiscussions, Error> {
        discussion_rows(&self.transaction()?, article)
    }
    pub fn context(&mut self, article: i64) -> Result<Context, Error> {
        let tx = self.transaction()?;
        let history = discussion_rows(&tx, article)?;
        Ok(Context {
            sources: query_list(
                &tx,
                article,
                "SELECT id,content,origin FROM source JOIN article_source ON source.id=article_source.source WHERE article=? ORDER BY id",
                |r| {
                    Ok(SourceItem {
                        id: r.get(0)?,
                        content: r.get(1)?,
                        origin: r.get(2)?,
                    })
                },
            )?,
            highlights: query_list(
                &tx,
                article,
                "SELECT id,h.source,start_utf16,end_utf16,quote FROM highlight h JOIN article_source a ON h.source=a.source WHERE article=? ORDER BY id",
                |r| {
                    Ok(HighlightItem {
                        id: r.get(0)?,
                        source: r.get(1)?,
                        start_utf16: r.get(2)?,
                        end_utf16: r.get(3)?,
                        quote: r.get(4)?,
                    })
                },
            )?,
            ideas: query_list(
                &tx,
                article,
                "SELECT id,text,source,highlight FROM idea WHERE article=? ORDER BY id",
                |r| {
                    Ok(IdeaItem {
                        id: r.get(0)?,
                        text: r.get(1)?,
                        source: r.get(2)?,
                        highlight: r.get(3)?,
                    })
                },
            )?,
            chapters: query_list(
                &tx,
                article,
                "SELECT id,title,position FROM chapter WHERE article=? ORDER BY position",
                |r| {
                    Ok(ChapterItem {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        position: r.get(2)?,
                    })
                },
            )?,
            discussions:history.discussions,
            messages:history.messages,
            items: query_list(
                &tx,
                article,
                "SELECT id,chapter,position,idea,discussion,message,source,passage FROM chapter_item WHERE article=? ORDER BY chapter,position",
                |r| {
                    Ok(ChapterEntry {
                        id: r.get(0)?,
                        chapter: r.get(1)?,
                        position: r.get(2)?,
                        idea: r.get(3)?,
                        discussion: r.get(4)?,
                        message: r.get(5)?,
                        source: r.get(6)?,
                        passage: r.get(7)?,
                    })
                },
            )?,
        })
    }

    pub fn free_discussions(&mut self) -> Result<ArticleDiscussions, Error> {
        let tx = self.transaction()?;
        let mut d_stmt = tx.prepare(
            "SELECT id,title,legacy_sync_id FROM discussion WHERE id NOT IN (SELECT discussion FROM article_discussion) ORDER BY id",
        )?;
        let discussions = d_stmt
            .query_map([], |r| {
                Ok(DiscussionItem {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    legacy_sync_id: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut m_stmt = tx.prepare(
            "SELECT id,discussion,role,body,legacy_sync_id FROM message WHERE discussion NOT IN (SELECT discussion FROM article_discussion) ORDER BY id",
        )?;
        let messages = m_stmt
            .query_map([], |r| {
                Ok(MessageItem {
                    id: r.get(0)?,
                    discussion: r.get(1)?,
                    role: r.get(2)?,
                    body: r.get(3)?,
                    legacy_sync_id: r.get(4)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        Ok(ArticleDiscussions {
            discussions,
            messages,
        })
    }

    pub fn delete_discussion(&mut self, discussion_id: i64) -> Result<(), Error> {
        use rusqlite::OptionalExtension;
        let tx = self.transaction()?;
        let has_table = |name: &str| -> rusqlite::Result<bool> {
            Ok(tx
                .query_row(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
                    [name],
                    |_| Ok(()),
                )
                .optional()?
                .is_some())
        };
        if has_table("import_card_origin")? {
            tx.execute(
                "DELETE FROM import_card_origin WHERE message IN (SELECT id FROM message WHERE discussion=?)",
                [discussion_id],
            )?;
        }
        if has_table("import_resume_message")? {
            tx.execute(
                "DELETE FROM import_resume_message WHERE message IN (SELECT id FROM message WHERE discussion=?)",
                [discussion_id],
            )?;
        }
        if has_table("import_unassigned_idea")? {
            tx.execute(
                "UPDATE import_unassigned_idea SET message=NULL WHERE message IN (SELECT id FROM message WHERE discussion=?)",
                [discussion_id],
            )?;
        }
        tx.execute("DELETE FROM chapter_item WHERE discussion=?", [discussion_id])?;
        tx.execute("DELETE FROM article_discussion WHERE discussion=?", [discussion_id])?;
        tx.execute("DELETE FROM message WHERE discussion=?", [discussion_id])?;
        tx.execute("DELETE FROM discussion WHERE id=?", [discussion_id])?;
        tx.commit()?;
        Ok(())
    }
}
