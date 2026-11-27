"""Verifies BT 006 in 2_backend-tests/bt-006-imap-evaluation-recovery.md."""

import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from urllib.request import urlopen

from backend_support import Fixture, PASSWORD, USERNAME, post_json, start_backend, wait_for
from relay import ImapRelay


class EvaluationRecoveryTest(unittest.TestCase):
    def test_incoming_mail_resumes_after_the_header_fetch_loses_contact(self):
        self.verify_read_after_transport_failure(apply_to_existing=False)

    def test_saved_rule_replay_resumes_after_the_header_fetch_loses_contact(self):
        self.verify_read_after_transport_failure(apply_to_existing=True)

    def verify_read_after_transport_failure(self, apply_to_existing):
        scratch = tempfile.TemporaryDirectory(prefix='aimap-evaluation-test-')
        self.addCleanup(scratch.cleanup)
        mailbox = Fixture()
        self.addCleanup(mailbox.close)
        relay = ImapRelay(mailbox.port, drop_headers=True)
        self.addCleanup(relay.close)
        path, address, _ = start_backend(self, Path(scratch.name))
        draft = dict(
            displayName='Evaluation recovery', serverAddress='127.0.0.1', port=relay.port,
            security='unencrypted', useLogin=True, username=USERNAME, password=PASSWORD,
        )
        with post_json(f'{address}/api/connections', draft) as response:
            self.assertEqual(response.status, 201)
            saved = json.load(response)
            self.assertEqual(saved['status'], 'connected')

        database = sqlite3.connect(path)
        self.addCleanup(database.close)
        message = 'invoice@example.test'

        def deliver():
            mailbox.request('deliver', messages=[dict(id=message, subject='Invoice')])

        def history():
            return database.execute(
                'SELECT outcome FROM processing_history WHERE connection_id = ?', (saved['id'],),
            ).fetchall()

        if apply_to_existing:
            deliver()
            wait_for('initial processing', lambda: history() == [('processed',)])

        rule = dict(
            title='Read invoices', position=1, continueAfterMatch=False, match='all',
            conditions=[dict(kind='text', field='subject', comparison='contains', value='Invoice')],
            actions=dict(markAsRead=True),
        )
        with post_json(f'{address}/api/connections/{saved["id"]}/rules', dict(
            rule=rule, applyToExistingInboxMail=apply_to_existing,
        )) as response:
            self.assertIn(response.status, (201, 202))
            queued = response.headers.get('Location') if response.status == 202 else None
        if queued:
            def saved_status():
                with urlopen(f'{address}{queued}', timeout=12) as response:
                    return json.load(response)['status'] == 'saved'

            wait_for('the queued rule save', saved_status)
        if not apply_to_existing:
            deliver()
        self.assertTrue(relay.dropped_fetch.wait(timeout=5), 'The relay did not interrupt a header fetch')

        def locations():
            copies = mailbox.request('inspect', ids=[message])[message]
            return [(copy['folder'], copy['read']) for copy in copies]

        wait_for('the invoice to become read after reconnecting', lambda: locations() == [('INBOX', True)])
        wait_for('the final processing outcome', lambda: history() == [('processed',)])
