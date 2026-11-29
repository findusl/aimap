"""Verifies BT 001 in 2_backend-tests/bt-001-processing-history-write-recovery.md."""

import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from urllib.request import Request, urlopen

from backend_support import (
    CONNECTIONS, Fixture, PASSWORD, USERNAME, connection_draft, request_json, rule_draft,
    start_backend, start_backend_process, stop_backend, wait_for,
)


class HistoryRecoveryTest(unittest.TestCase):
    def test_stopped_connection_preserves_completed_action_after_history_failure(self):
        with tempfile.TemporaryDirectory(prefix='aimap-action-history-test-') as scratch:
            mailbox = Fixture()
            self.addCleanup(mailbox.close)
            directory = Path(scratch)
            path, address, output, backend = start_backend_process(self, directory)
            status, saved, _ = request_json(address, 'POST', CONNECTIONS, connection_draft(mailbox))
            self.assertEqual(status, 201)
            route = f'{CONNECTIONS}/{saved["id"]}'
            history = f'{route}/action-history'
            rule = rule_draft('File invoices', actions={'moveToFolder': 'Archive'})
            status, _, headers = request_json(address, 'POST', f'{route}/rules', {'rule': rule})
            if status == 202:
                wait_for('the invoice rule save', lambda: request_json(address, 'GET', headers['Location'])[1]['status'] == 'saved')
            else:
                self.assertEqual(status, 201)

            original_id = 'before-write-failure@example.test'
            mailbox.request('deliver', messages=[dict(id=original_id, subject='invoice before the history write failure')])
            original = wait_for('the recorded first move', lambda: request_json(address, 'GET', history)[1])
            self.assertEqual([entry['outcome'] for entry in original], ['performed'])
            database = sqlite3.connect(path)
            self.addCleanup(database.close)
            with database:
                database.execute('''
                    CREATE TRIGGER reject_action_history BEFORE INSERT ON action_history
                    BEGIN SELECT RAISE(ABORT, 'test action history failure'); END
                ''')
            message_id = 'missing-write@example.test'
            subject = 'invoice during a history write failure'
            mailbox.request('deliver', messages=[dict(id=message_id, subject=subject)])
            wait_for('the move to Archive', lambda: mailbox.request('inspect', ids=[message_id])[message_id][0]['folder'] == 'Archive')
            wait_for('the rejected action history write', lambda: 'Retrying the sorting outcome write' in output.read_text())

            status, stopped, _ = request_json(address, 'PUT', f'{route}/activity', {'active': False})
            self.assertEqual((status, stopped['status']), (200, 'notConnected'))
            stop_backend(backend)
            _, address, _, _ = start_backend_process(self, directory)
            status, entries, _ = request_json(address, 'GET', history)
            self.assertEqual(status, 200)
            self.assertEqual(len(entries), 2)
            entry, recorded_original = entries
            self.assertEqual(recorded_original, original[0])
            self.assertEqual(
                (entry['ruleTitle'], entry['subject'], entry['action'], entry['destinationFolder'], entry['outcome']),
                ('File invoices', subject, 'move', 'Archive', 'performed'),
            )
            self.assertGreater(entry['determinedAt'], 0)

            with database:
                database.execute('DROP TRIGGER reject_action_history')
            self.assertEqual(request_json(address, 'GET', history)[:2], (200, entries))
            status, active, _ = request_json(address, 'PUT', f'{route}/activity', {'active': True})
            self.assertEqual((status, active['status']), (200, 'connected'))
            self.assertEqual(request_json(address, 'GET', history)[:2], (200, entries))
            self.assertEqual([record['folder'] for record in mailbox.request('inspect', ids=[message_id])[message_id]], ['Archive'])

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
