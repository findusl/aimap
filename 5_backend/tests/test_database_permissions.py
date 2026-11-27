"""Verifies BT 032 in 2_backend-tests/bt-032-private-database-file-permissions.md."""

import os
from pathlib import Path
import stat
import tempfile
import unittest

from backend_support import get_json, start_backend_process, stop_backend


@unittest.skipUnless(os.name == 'posix', 'POSIX database mode bits')
class DatabasePermissionsTest(unittest.TestCase):
    def test_the_database_is_private_when_created_and_reopened(self):
        with tempfile.TemporaryDirectory(prefix='aimap-database-mode-') as directory:
            previous_mask = os.umask(0)
            try:
                self.verify_database(Path(directory))
            finally:
                os.umask(previous_mask)

    def verify_database(self, directory):
        path, address, _, backend = start_backend_process(self, directory)
        try:
            self.assertEqual(get_json(f'{address}/api/connections'), [])
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        finally:
            stop_backend(backend)

        path.chmod(0o644)
        _, address, _, backend = start_backend_process(self, directory)
        try:
            self.assertEqual(get_json(f'{address}/api/connections'), [])
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        finally:
            stop_backend(backend)
