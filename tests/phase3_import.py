"""Headless acceptance, using only freshly authored SQLite/ZIP fixtures."""
import hashlib
import json
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

EXE = Path(sys.argv.pop(1)).resolve()
KEY = "c:/users/fixture/appdata/roaming/com.sixu.desktop/article"
BODY = b"\xef\xbb\xbf# heading\r\n![image](asset.bin)\r\n"


from contextlib import contextmanager

@contextmanager
def database(path):
    conn = sqlite3.connect(path)
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def digest_tree(root):
    return {p.relative_to(root).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in root.rglob("*") if p.is_file()}


class ImportTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.profile = self.root / "legacy"
        self.files = self.profile / "article"
        self.files.mkdir(parents=True)
        (self.files / "Story.md").write_bytes(BODY)
        (self.files / "asset.bin").write_bytes(bytes(range(256)))
        (self.profile / "store.json").write_text("{}")
        db = sqlite3.connect(self.profile / "note.db")
        db.executescript("""
        CREATE TABLE sixu_writing_projects(id,workspaceKey,documentPath,goal);
        CREATE TABLE marks(id,sourceId,content,url);
        INSERT INTO marks VALUES(8,'source','A😀B','book'),(9,'excerpt','😀',null),(10,null,'unlinked',null);
        CREATE TABLE sixu_source_highlights(id,mark_id,start_offset,end_offset,quote);
        INSERT INTO sixu_source_highlights VALUES('high',8,1,3,'😀');
        CREATE TABLE sixu_writing_sources(projectId,sourceId);
        INSERT INTO sixu_writing_sources VALUES('proj','excerpt');
        CREATE TABLE sixu_collection_sources(workspaceKey,collectionPath,sourceId);
        CREATE TABLE sixu_excerpt_origins(excerptId,originalId);
        INSERT INTO sixu_excerpt_origins VALUES('excerpt','source');
        CREATE TABLE sixu_highlight_excerpts(projectId,highlightId,excerptId);
        INSERT INTO sixu_highlight_excerpts VALUES('proj','high','excerpt');
        CREATE TABLE sixu_idea_cards(id,article_id,content,mark_id,highlight_id,message_id,item_id);
        INSERT INTO sixu_idea_cards VALUES('card','proj','claim',8,'high',56,17),('loose',null,'question',null,null,null,null);
        CREATE TABLE sixu_chapters(id,projectId,title,position);
        INSERT INTO sixu_chapters VALUES('ch','proj','Chapter',3);
        CREATE TABLE sixu_chapter_items(id,chapterId,sourceId,passage,conversationSyncId,messageSyncId);
        INSERT INTO sixu_chapter_items VALUES(17,'ch',null,'claim',null,null),(20,'ch',null,'quotation','disc','msg'),(21,'ch','excerpt',null,null,null);
        CREATE TABLE conversations(id,title,syncId);
        INSERT INTO conversations VALUES(12,'Discussion','disc');
        CREATE TABLE chats(id,conversationId,role,content,syncId);
        INSERT INTO chats VALUES(56,12,'system','original answer','msg');
        CREATE TABLE sixu_writing_conversations(projectId,conversationSyncId);
        INSERT INTO sixu_writing_conversations VALUES('proj','disc');
        CREATE TABLE mystery(id,data);
        INSERT INTO mystery VALUES(7,X'FF00');
        """)
        db.execute("INSERT INTO sixu_writing_projects VALUES('proj',?,'story.md','draft')",(KEY,))
        db.execute("INSERT INTO sixu_collection_sources VALUES(?,'','source')",(KEY,))
        db.commit()
        db.close()

    def archive(self, custom=False):
        arc = self.root / "sample.ngbackup"
        with zipfile.ZipFile(arc, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("manifest.json", json.dumps(dict(format="notegen-backup",version=1,
                        workspaceIncluded=True,workspaceWasCustom=custom)))
            for p in self.profile.rglob("*"):
                if p.is_file():
                    rel = p.relative_to(self.profile).as_posix()
                    z.write(p, "workspace/"+rel[8:] if custom and rel.startswith("article/") else "app-data/"+rel)
        return arc

    def run_import(self, src, dest, *opts, expected=0):
        result = subprocess.run([EXE, src, dest, *opts], capture_output=True)
        self.assertEqual(result.returncode, expected, result.stderr.decode(errors="replace"))

    def test_archive_roundtrip_and_independent_provenance(self):
        arc = self.archive()
        dest = self.root / "new"
        dest.mkdir()
        self.run_import(arc,dest)
        self.assertEqual(digest_tree(self.files),digest_tree(dest/"articles"))
        with database(dest/"writing.sqlite3") as c:
            self.assertEqual(c.execute("SELECT source.content,h.quote FROM chapter_item ci JOIN idea i ON i.id=ci.idea JOIN highlight h ON h.id=i.highlight JOIN source ON source.id=h.source").fetchall(),[("A😀B","😀")])
            self.assertEqual(c.execute("SELECT ci.passage,m.body,d.legacy_sync_id,m.legacy_sync_id FROM chapter_item ci JOIN message m ON m.id=ci.message JOIN discussion d ON d.id=m.discussion").fetchall(),[("quotation","original answer","disc","msg")])
            self.assertEqual(c.execute("SELECT b.content FROM chapter_item ci JOIN import_origin o ON o.excerpt=ci.source JOIN source b ON b.id=o.original").fetchone(),("A😀B",))
            self.assertEqual(c.execute("SELECT count(*) FROM import_unassigned_idea").fetchone(),(1,))
            self.assertEqual(c.execute("SELECT scope FROM import_link ORDER BY scope").fetchall(),[("article",),("collection",)])
        report=json.loads((dest/"import-report.json").read_bytes())
        self.assertEqual(report["archived_tables"]["mystery"],1)
        self.assertIn("audience",report["missing_columns"]["sixu_writing_projects"])
        before=digest_tree(dest)
        self.run_import(arc,dest)
        self.assertEqual(before,digest_tree(dest))
        (dest/"articles/Story.md").write_text("new draft")
        self.run_import(arc,dest,expected=1)
        self.assertEqual((dest/"articles/Story.md").read_text(),"new draft")

    def test_custom_archive_and_offline_custom_copy(self):
        key="d:/custom/root"
        (self.profile/"store.json").write_text(json.dumps({"workspacePath":key}))
        with database(self.profile/"note.db") as c:
            for table in ("sixu_writing_projects","sixu_collection_sources"):
                c.execute(f"UPDATE {table} SET workspaceKey=?",(key,))
        self.run_import(self.archive(custom=True),self.root/"from-zip")
        outside=self.root/"copied-workspace"
        self.files.rename(outside)
        self.run_import(self.profile,self.root/"from-dir","--workspace-copy",outside)
        self.assertEqual(digest_tree(outside),digest_tree(self.root/"from-dir/articles"))

    def test_committed_wal_and_unchanged_source(self):
        writer=sqlite3.connect(self.profile/"note.db")
        try:
            writer.execute("PRAGMA journal_mode=WAL")
            writer.execute("PRAGMA wal_autocheckpoint=0")
            writer.execute("INSERT INTO marks VALUES(90,null,'only in WAL',null)")
            writer.commit()
            src=self.root/"closed-copy"
            shutil.copytree(self.profile,src)
        finally:
            writer.close()
        self.assertTrue((src/"note.db-wal").stat().st_size>32)
        before=digest_tree(src)
        self.run_import(src,self.root/"out")
        self.assertEqual(before,digest_tree(src))
        with database(self.root/"out/writing.sqlite3") as c:
            self.assertEqual(c.execute("SELECT content FROM source WHERE id=90").fetchone(),("only in WAL",))

    def test_orphan_report_and_identity_collision(self):
        with database(self.profile/"note.db") as c:
            c.execute("UPDATE sixu_chapter_items SET messageSyncId='missing' WHERE id=20")
            c.execute("INSERT INTO sixu_writing_projects VALUES('other','d:/other','story.md','other')")
        dest=self.root/"review"
        self.run_import(self.archive(),dest,expected=2)
        r=json.loads((dest/"import-report.json").read_bytes())
        self.assertFalse(r["verified"])
        self.assertTrue(any("chapter item" in x for x in r["issues"]))
        self.assertTrue(any("project" in x for x in r["issues"]))
        with database(dest/"writing.sqlite3") as c:
            self.assertEqual(c.execute("SELECT count(*) FROM import_project").fetchone(),(1,))

    def test_invalid_archive_leaves_target_empty(self):
        arc=self.archive()
        with zipfile.ZipFile(arc,"a") as z:z.writestr("../escaped","bad")
        dest=self.root/"empty"
        dest.mkdir()
        self.run_import(arc,dest,expected=1)
        self.assertEqual(list(dest.iterdir()),[])
        self.assertFalse((self.root/"escaped").exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
