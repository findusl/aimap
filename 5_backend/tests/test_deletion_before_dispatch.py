"""Verifies BT 043 in 2_backend-tests/bt-043-imap-deletion-before-ai-dispatch.md."""

from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest

from backend_support import (
    CONNECTIONS, DeciderFixture, Fixture, connection_draft, get_json, request_json,
    rule_draft, start_backend, wait_for,
)


class DeletionBeforeDispatchTest(unittest.TestCase):
    def test_body_returned_with_old_flags_stays_out_of_the_next_ai_request(self):
        scratch = TemporaryDirectory(prefix='aimap-deletion-before-dispatch-')
        self.addCleanup(scratch.cleanup)
        mailbox, decider = Fixture(), DeciderFixture()
        self.addCleanup(mailbox.close)
        self.addCleanup(decider.close)
        path, address, _ = start_backend(self, Path(scratch.name), AIMAP_DECIDER_URL=decider.url)
        status, account, _ = request_json(address, 'POST', CONNECTIONS, connection_draft(mailbox))
        self.assertEqual(status, 201)
        self.assertEqual(account['status'], 'connected')
        database = sqlite3.connect(path)
        self.addCleanup(database.close)

        target = 'mark-after-body@example.test'
        later = 'unmarked-control@example.test'
        question = 'Is this an invoice?'
        for marker in (target, later):
            decider.request('answer', marker=marker, question=question, decision=True)
        mailbox.request('deliver', messages=[dict(id=target, subject='Invoice', body=target)])
        wait_for('the target to be processed without rules', lambda: database.execute(
            'SELECT outcome FROM processing_history WHERE connection_id = ?', [account['id']],
        ).fetchall() == [('processed',)])

        mailbox.request('markDeletedAfterBody', message=target)
        condition = dict(kind='trueOrFalse', question=question, minimumConfidencePercent=80)
        draft = dict(rule=rule_draft('Read invoices', condition=condition), applyToExistingInboxMail=True)
        status, _, headers = request_json(address, 'POST', f'{CONNECTIONS}/{account["id"]}/rules', draft)
        self.assertIn(status, (201, 202))
        if status == 202:
            wait_for('the rule save', lambda: get_json(address + headers['Location'])['status'] == 'saved')

        def inspect(message):
            return mailbox.request('inspect', ids=[message])[message]

        wait_for('the body response to trigger deletion', lambda: inspect(target)[0]['deleted'])
        wait_for('the rule replay to settle', lambda: database.execute(
            'SELECT 1 FROM rule_replays WHERE connection_id = ?', [account['id']],
        ).fetchone() is None)

        mailbox.request('deliver', messages=[dict(id=later, subject='Invoice', body=later)])
        wait_for('the later invoice to become read', lambda: inspect(later)[0]['read'])
        self.assertEqual(decider.request('observe', marker=later, question=question)['count'], 1)
        self.assertEqual(decider.request('observe', marker=target, question=question)['count'], 0)
        copy, = inspect(target)
        self.assertEqual((copy['folder'], copy['read'], copy['deleted']), ('INBOX', False, True))
