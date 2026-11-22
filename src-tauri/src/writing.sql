PRAGMA user_version = 1;
CREATE TABLE article (
    id INTEGER PRIMARY KEY, path TEXT NOT NULL, path_key TEXT NOT NULL UNIQUE
);
CREATE TABLE pending_move (
    article INTEGER PRIMARY KEY REFERENCES article, old_path TEXT NOT NULL, new_path TEXT NOT NULL,
    new_key TEXT NOT NULL UNIQUE, file_identity TEXT NOT NULL
);
CREATE TABLE source (
    id INTEGER PRIMARY KEY, content TEXT NOT NULL, origin TEXT
);
CREATE TABLE article_source (
    article INTEGER NOT NULL REFERENCES article, source INTEGER NOT NULL REFERENCES source,
    PRIMARY KEY(article, source)
);
CREATE TABLE highlight (
    id INTEGER PRIMARY KEY, source INTEGER NOT NULL REFERENCES source,
    start_utf16 INTEGER NOT NULL, end_utf16 INTEGER NOT NULL, quote TEXT NOT NULL,
    UNIQUE(id,source)
);
CREATE TABLE idea (
    id INTEGER PRIMARY KEY, article INTEGER NOT NULL REFERENCES article, text TEXT NOT NULL,
    source INTEGER REFERENCES source, highlight INTEGER REFERENCES highlight,
    FOREIGN KEY(article,source) REFERENCES article_source(article,source),
    FOREIGN KEY(highlight,source) REFERENCES highlight(id,source),
    CHECK(highlight IS NULL OR source IS NOT NULL), UNIQUE(id,article)
);
CREATE TABLE chapter (
    id INTEGER PRIMARY KEY, article INTEGER NOT NULL REFERENCES article, title TEXT NOT NULL,
    position INTEGER NOT NULL, UNIQUE(article,position), UNIQUE(id,article)
);
CREATE TABLE discussion (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, legacy_sync_id TEXT UNIQUE
);
CREATE TABLE article_discussion (
    article INTEGER NOT NULL REFERENCES article, discussion INTEGER NOT NULL REFERENCES discussion,
    PRIMARY KEY(article,discussion)
);
CREATE TABLE message (
    id INTEGER PRIMARY KEY, discussion INTEGER NOT NULL REFERENCES discussion,
    role TEXT NOT NULL, body TEXT NOT NULL, legacy_sync_id TEXT UNIQUE, UNIQUE(id,discussion)
);
CREATE TABLE chapter_item (
    id INTEGER PRIMARY KEY, article INTEGER NOT NULL, chapter INTEGER NOT NULL, position INTEGER NOT NULL,
    idea INTEGER, discussion INTEGER, message INTEGER,
    FOREIGN KEY(chapter,article) REFERENCES chapter(id,article),
    FOREIGN KEY(idea,article) REFERENCES idea(id,article),
    FOREIGN KEY(article,discussion) REFERENCES article_discussion(article,discussion),
    FOREIGN KEY(message,discussion) REFERENCES message(id,discussion),
    CHECK((idea IS NOT NULL AND discussion IS NULL AND message IS NULL) OR
          (idea IS NULL AND discussion IS NOT NULL AND message IS NOT NULL)),
    UNIQUE(chapter,position)
);

