"""Windows standalone backup acceptance. Uses the phase-3 synthetic archive only."""
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

BIN = Path(sys.argv.pop(1)).resolve()
# phase3_import consumes the path of its own CLI from argv.
sys.argv.insert(1, str(BIN / "sixu-import.exe"))
import phase3_import as stage3


class BackupTests(unittest.TestCase):
    def setUp(self):
        fixture = stage3.ImportTests()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        self.base = fixture.root
        self.profile = self.base / "active"
        self.store = self.base / "snapshots"
        self.dest = self.base / "restored"
        fixture.run_import(fixture.archive(), self.profile)
        with stage3.database(self.profile/"settings.sqlite3") as db:
            db.execute("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT)")
            db.execute("INSERT INTO settings VALUES('sample','中文')")
        extra=self.profile/"legacy-assets"/"image"
        extra.mkdir(parents=True)
        (extra/"old.bin").write_bytes(bytes(range(255)))

    def cli(self, command, *extra, success=True):
        result=subprocess.run([BIN/"sixu-backup.exe",command,self.profile,self.store,*extra],
                              capture_output=True,encoding="utf-8")
        self.assertEqual(result.returncode == 0, success, result.stderr)
        return result.stdout.strip() if success else result.stderr.strip()

    def check_reconciliation(self):
        for folder in ["articles","legacy-assets","original"]:
            self.assertEqual(stage3.digest_tree(self.profile/folder), stage3.digest_tree(self.dest/folder))
        for name in ["writing.sqlite3","settings.sqlite3"]:
            with closing(sqlite3.connect(self.profile/name)) as src, closing(sqlite3.connect(self.dest/name)) as dst:
                self.assertEqual(list(src.iterdump()),list(dst.iterdump()))
                self.assertEqual(dst.execute("pragma integrity_check").fetchone(),("ok",))
                self.assertEqual(dst.execute("pragma foreign_key_check").fetchall(),[])
        with closing(sqlite3.connect(self.dest/"writing.sqlite3")) as db:
            self.assertEqual(db.execute("select source.content,h.quote from chapter_item ci join idea i on i.id=ci.idea join highlight h on h.id=i.highlight join source on source.id=h.source").fetchall(),[("A😀B","😀")])
            self.assertEqual(db.execute("select m.body,d.legacy_sync_id from chapter_item ci join message m on m.id=ci.message join discussion d on d.id=m.discussion").fetchall(),[("original answer","disc")])

    def test_auto_wal_and_roundtrip(self):
        with closing(sqlite3.connect(self.profile/"writing.sqlite3")) as live:
            live.execute("pragma journal_mode=WAL")
            live.execute("pragma wal_autocheckpoint=0")
            live.execute("update message set role='author' where id=56")
            live.commit()
            self.assertTrue((self.profile/"writing.sqlite3-wal").stat().st_size)
            self.cli("auto")
            self.cli("auto")
            self.assertEqual(len(list(self.store.glob("*.sixubackup"))),1)
        self.dest.mkdir()
        self.cli("restore",self.dest)
        self.check_reconciliation()
        self.cli("restore",self.dest,success=False)

    def test_corruption_and_fallback(self):
        first=Path(self.cli("create"))
        second=Path(self.cli("create"))
        second.write_bytes(second.read_bytes()[:40])
        (self.profile/"settings.sqlite3").write_bytes(b"broken settings")
        damaged_settings=stage3.digest_tree(self.profile)
        self.cli("create",success=False)
        self.assertEqual(damaged_settings,stage3.digest_tree(self.profile))
        (self.profile/"writing.sqlite3").write_bytes(b"broken data")
        self.cli("create",success=False)
        (self.profile/"import-report.json").write_bytes(b"{bad")
        before=stage3.digest_tree(self.profile)
        candidates=json.loads(self.cli("list"))
        self.assertTrue(candidates[0]["error"])
        self.assertIsNone(candidates[1]["error"])
        self.cli("restore",self.dest)
        self.assertEqual(before,stage3.digest_tree(self.profile))
        marker=json.loads((self.dest/"restore-report.json").read_bytes())
        self.assertEqual(marker["snapshot"],first.name)
        self.assertEqual(len(marker["skipped"]),1)
        with closing(sqlite3.connect(self.dest/"settings.sqlite3")) as db:
            self.assertEqual(db.execute("select value from settings").fetchone(),("中文",))
        first.write_bytes(b"truncated")
        self.cli("restore",self.base/"failed",success=False)
        self.assertFalse((self.base/"failed").exists())

    def test_invalid_config_and_retention(self):
        for _ in range(8): self.cli("create")
        self.assertEqual(len(list(self.store.glob("*.sixubackup"))),7)
        (self.profile/"import-report.json").write_bytes(b"bad JSON")
        self.assertIn("import-report",self.cli("create",success=False))
        self.cli("restore",self.dest)
        self.assertTrue(json.loads((self.dest/"import-report.json").read_bytes())["verified"])


if __name__=="__main__":
    unittest.main(verbosity=2)
