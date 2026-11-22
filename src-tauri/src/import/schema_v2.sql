ALTER TABLE chapter_item RENAME TO chapter_item_v1;
CREATE TABLE chapter_item (
 id INTEGER PRIMARY KEY, article INTEGER NOT NULL, chapter INTEGER NOT NULL, position INTEGER NOT NULL,
 idea INTEGER, discussion INTEGER, message INTEGER, source INTEGER REFERENCES source, passage TEXT,
 FOREIGN KEY(chapter,article) REFERENCES chapter(id,article),
 FOREIGN KEY(idea,article) REFERENCES idea(id,article),
 FOREIGN KEY(article,discussion) REFERENCES article_discussion(article,discussion),
 FOREIGN KEY(message,discussion) REFERENCES message(id,discussion),
 CHECK((discussion IS NULL)=(message IS NULL)),
 CHECK(idea IS NOT NULL OR message IS NOT NULL OR source IS NOT NULL OR passage IS NOT NULL),
 UNIQUE(chapter,position)
);
INSERT INTO chapter_item(id,article,chapter,position,idea,discussion,message)
 SELECT id,article,chapter,position,idea,discussion,message FROM chapter_item_v1;
DROP TABLE chapter_item_v1;
PRAGMA user_version=2;
