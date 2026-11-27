"""Check the storage fault against real SQLite transactions using AIMAP's schema."""

from contextlib import closing
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest


FIXTURES = Path(__file__).resolve().parents[2]
BINARY = FIXTURES / "target" / "debug" / ("aimap-storage-fixture.exe" if os.name == "nt" else "aimap-storage-fixture")
MIGRATIONS = FIXTURES.parents[2] / "5_backend" / "migrations"
TOKEN = "a" * 32
TARGET = ("AIMAP fixtures' mail", "localhost", "10001")


def control(scratch, command, *endpoint, check=True):
    return subprocess.run(
        [BINARY, command, TOKEN, *endpoint],
        cwd=scratch, capture_output=True, check=check, text=True, timeout=10,
    )


class StorageFaultContract(unittest.TestCase):
    def test_rejects_the_selected_stop_until_disarmed(self):
        with tempfile.TemporaryDirectory(prefix="aimap-e2e-") as scratch, closing(
            sqlite3.connect(Path(scratch) / "aimap.sqlite3")
        ) as database:
            for migration in sorted(MIGRATIONS.glob("*.sql")):
                database.executescript(migration.read_text())
            database.executemany(
                """INSERT INTO connections (id, display_name, server_address, port, security, state)
                   VALUES (?, ?, ?, ?, 'unencrypted', 'connected')""",
                [
                    ("target'", *TARGET),
                    ("other port", *TARGET[:2], "10002"),
                    ("other name", "Another mailbox", *TARGET[1:]),
                ],
            )
            database.commit()
            absent = control(scratch, "arm", *TARGET[:2], "10000", check=False)
            self.assertNotEqual(absent.returncode, 0)
            self.assertIn("requires exactly one saved connection", absent.stderr)
            with database:
                database.execute(
                    """INSERT INTO connections (id, display_name, server_address, port, security, state)
                       VALUES ('duplicate', ?, ?, ?, 'unencrypted', 'connected')""", TARGET,
                )
            ambiguous = control(scratch, "arm", *TARGET, check=False)
            self.assertNotEqual(ambiguous.returncode, 0)
            self.assertIn("requires exactly one saved connection", ambiguous.stderr)
            with database:
                database.execute("DELETE FROM connections WHERE id = 'duplicate'")
            before = database.execute("SELECT * FROM connections WHERE id = ?", ("target'",)).fetchone()
            control(scratch, "arm", *TARGET)
            database.execute("BEGIN")
            with self.assertRaisesRegex(sqlite3.IntegrityError, f"^AIMAP test storage fault: reject Stop {TOKEN}$"):
                database.execute(
                    "UPDATE connections SET state = 'stopped', display_name = 'unexpected' WHERE id = ?", ("target'",)
                )
            self.assertEqual(database.execute("SELECT * FROM connections WHERE id = ?", ("target'",)).fetchone(), before)
            database.execute("UPDATE connections SET state = 'reconnecting' WHERE id = ?", ("target'",))
            database.execute("UPDATE connections SET state = 'stopped' WHERE id <> ?", ("target'",))
            database.commit()
            self.assertEqual(database.execute("SELECT count(*) FROM connections WHERE state = 'stopped'").fetchone(), (2,))
            control(scratch, "disarm")
            with database:
                database.execute("UPDATE connections SET state = 'stopped' WHERE id = ?", ("target'",))
            self.assertEqual(database.execute("SELECT count(*) FROM connections WHERE state = 'stopped'").fetchone(), (3,))

    def test_refuses_unowned_missing_and_symlinked_databases(self):
        with tempfile.TemporaryDirectory(prefix="other-deployment-") as scratch:
            foreign = Path(scratch) / "aimap.sqlite3"
            foreign.touch()
            rejected = control(scratch, "disarm", check=False)
            self.assertNotEqual(rejected.returncode, 0)
            self.assertIn("require a runner-owned database", rejected.stderr)
            self.assertEqual(foreign.stat().st_size, 0)
        with tempfile.TemporaryDirectory(prefix="aimap-e2e-") as scratch:
            database_path = Path(scratch) / "aimap.sqlite3"
            rejected = control(scratch, "arm", *TARGET, check=False)
            self.assertNotEqual(rejected.returncode, 0)
            self.assertIn("require a runner-owned database", rejected.stderr)
            self.assertFalse(database_path.exists())
            other = Path(scratch) / "other.sqlite3"
            other.touch()
            try:
                database_path.symlink_to(other)
            except OSError as error:
                self.skipTest(f"Cannot create symlink: {error}")
            rejected = control(scratch, "arm", *TARGET, check=False)
            self.assertNotEqual(rejected.returncode, 0)
            self.assertIn("require a runner-owned database", rejected.stderr)
            self.assertEqual(other.stat().st_size, 0)


if __name__ == "__main__":
    unittest.main()
