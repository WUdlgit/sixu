"""Independent, read-only check of a v1 default-workspace archive and its phase-3 output."""
import hashlib
import json
import sqlite3
import sys
import zipfile
from contextlib import closing
from pathlib import Path


def verify(archive, output):
    with zipfile.ZipFile(archive) as package, closing(sqlite3.connect(":memory:")) as old, \
            closing(sqlite3.connect((output / "writing.sqlite3").resolve().as_uri()+"?mode=ro", uri=True)) as new:
        prefix = "app-data/article/"
        files = {n[len(prefix):]: package.read(n) for n in package.namelist()
                 if n.startswith(prefix) and not n.endswith("/")}
        root = output / "articles"
        assert files == {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}
        old.deserialize(package.read("app-data/note.db"))
        pairs = [
            ("修订", "select id,projectId,content,label,createdAt from sixu_article_revisions order by id",
             "select r.id,p.legacy_id,r.content,r.label,r.created from import_revision r join import_project p on p.article=r.article order by r.id"),
            ("会话", "select id,title,syncId from conversations order by id",
             "select id,title,legacy_sync_id from discussion order by id"),
            ("消息", "select id,conversationId,role,coalesce(content,''),syncId from chats order by id",
             "select id,discussion,role,body,legacy_sync_id from message order by id"),
            ("文章", "select id,documentPath,goal,audience,outline,stage from sixu_writing_projects order by id",
             "select p.legacy_id,a.path_key,p.goal,p.audience,p.outline,p.stage from import_project p join article a on a.id=p.article order by p.legacy_id")
        ]
        counts = {}
        for label, a, b in pairs:
            expected = old.execute(a).fetchall()
            assert expected == new.execute(b).fetchall(), label
            counts[label] = len(expected)
        assert new.execute("pragma integrity_check").fetchall() == [("ok",)]
        assert new.execute("pragma foreign_key_check").fetchall() == []
        # Verify every retained field against the original row, including unprojected chat metadata.
        for table, row, payload in new.execute("select kind,old_row,payload from import_record"):
            query = 'select * from "' + table.replace('"','""') + '" where rowid=?'
            cur = old.execute(query,(row,))
            expected = {c[0]: ({"bytes":list(v)} if isinstance(v,bytes) else v)
                        for c,v in zip(cur.description,cur.fetchone())}
            assert expected == json.loads(payload), (table,row)
        with archive.open("rb") as a, (output/"original/source.ngbackup").open("rb") as b:
            assert hashlib.file_digest(a,"sha256").digest() == hashlib.file_digest(b,"sha256").digest()
        print(json.dumps(dict(files=len(files), bytes=sum(map(len,files.values())), rows=counts,
                              chapter_items=new.execute("select count(*) from chapter_item").fetchone()[0]),
                         ensure_ascii=False))


if __name__ == "__main__":
    verify(Path(sys.argv[1]),Path(sys.argv[2]))
