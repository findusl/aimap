"""Verifies BT 001 in 2_backend-tests/bt-001-processing-history-write-recovery.md."""

import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from urllib.request import Request, urlopen

from backend_support import Fixture, PASSWORD, USERNAME, start_backend, wait_for


class HistoryRecoveryTest(unittest.TestCase):
    def test_watcher_recovers_after_history_insert_fails(self):
        scratch = tempfile.TemporaryDirectory(prefix='aimap-history-test-')
        self.addCleanup(scratch.cleanup)
        mailbox = Fixture()
        self.addCleanup(mailbox.close)
        path, address, output = start_backend(self, Path(scratch.name))
        data = dict(
            displayName='History recovery', serverAddress='127.0.0.1', port=mailbox.port,
            security='unencrypted', useLogin=True, username=USERNAME, password=PASSWORD,
        )
        request = Request(
            f'{address}/api/connections', data=json.dumps(data).encode(),
            headers={'Content-Type': 'application/json'},
        )
        with urlopen(request, timeout=12) as response:
            self.assertEqual(response.status, 201)
            saved = json.load(response)
            self.assertEqual(saved['status'], 'connected')

        database = sqlite3.connect(path)
        self.addCleanup(database.close)

        def history():
            return database.execute(
                'SELECT uid, outcome FROM processing_history WHERE connection_id = ? ORDER BY uid',
                (saved['id'],),
            ).fetchall()

        def deliver(message):
            mailbox.request('deliver', messages=[dict(id=f'{message}@example.test', subject=message)])

        deliver('before-failure')
        wait_for('the first processed message', lambda: history() == [(1, 'processed')])
        history_error = 'Could not record IMAP processing history.'
        self.assertNotIn(history_error, output.read_text())
        with database:
            database.execute('''
                CREATE TRIGGER reject_history BEFORE INSERT ON processing_history WHEN NEW.uid = 2
                BEGIN SELECT RAISE(ABORT, 'test history failure'); END
            ''')
        deliver('during-failure')
        wait_for('the backend to report a failed history write', lambda: history_error in output.read_text())
        self.assertEqual(history(), [(1, 'processed')])

        with database:
            database.execute('DROP TRIGGER reject_history')
        wait_for('the missed message to be recorded', lambda: history() == [(1, 'processed'), (2, 'processed')])
        deliver('after-recovery')
        expected = [(uid, 'processed') for uid in (1, 2, 3)]
        wait_for('the next message to be recorded', lambda: history() == expected)
        wait_for('the recovered inbox watcher', lambda: mailbox.request('counters')['watchers'] == 1)
