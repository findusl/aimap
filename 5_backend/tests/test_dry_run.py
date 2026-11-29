"""Verify BT 052 and BT 053 in 2_backend-tests/."""

from pathlib import Path
import sqlite3
import tempfile

from backend_support import (
    CONNECTIONS, Fixture, HttpContractTest, connection_draft, request_json, rule_draft,
    start_backend_process, stop_backend, wait_for,
)


class DryRunTest(HttpContractTest):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory(prefix='aimap-dry-run-')
        self.addCleanup(scratch.cleanup)
        self.directory = Path(scratch.name)
        self.mailbox = Fixture()
        self.addCleanup(self.mailbox.close)
        self.start_backend()
        saved, _ = self.request('POST', CONNECTIONS, connection_draft(self.mailbox), expected=201)
        self.assertFalse(saved['dryRun'])
        self.assertEqual(saved['status'], 'connected')
        self.route = f'{CONNECTIONS}/{saved["id"]}'
        rule = rule_draft('Read invoices')
        status, _, headers = request_json(self.address, 'POST', self.route + '/rules', {'rule': rule})
        if status == 202:
            wait_for('the initial rule save', lambda: self.request('GET', headers['Location'], expected=200)[0]['status'] == 'saved')
        else:
            self.assertEqual(status, 201)

    def start_backend(self):
        self.database_path, self.address, _, self.backend = start_backend_process(self, self.directory)

    def mode(self, enabled, *, expected=200):
        return self.request('PUT', self.route + '/dry-run', {'enabled': enabled}, expected=expected)[0]

    def connection(self):
        connections, _ = self.request('GET', CONNECTIONS, expected=200)
        self.assertEqual(len(connections), 1)
        return connections[0]

    def deliver(self, marker):
        subject = f'invoice {marker}'
        message = f'{marker}@example.test'
        self.mailbox.request('deliver', messages=[dict(id=message, subject=subject)])
        return message, subject

    def mail_state(self, message):
        copies = self.mailbox.request('inspect', ids=[message])[message]
        return [(row['folder'], row['read']) for row in copies]

    def assert_history(self, subject, outcomes):
        def matching_history():
            entries, _ = self.request('GET', self.route + '/action-history', expected=200)
            matches = [row for row in entries if row['subject'] == subject]
            return matches if len(matches) >= len(outcomes) else None

        entries = wait_for(f'{subject} to have its recorded actions', matching_history)
        self.assertEqual([(entry['outcome'], entry['dryRun']) for entry in entries], outcomes)
        self.assertTrue(all(entry['action'] == 'markAsRead' and entry['ruleTitle'] == 'Read invoices' for entry in entries))
        return entries

    def test_queued_preview_and_history_survive_restart(self):
        self.assertTrue(self.mode(True)['dryRun'])
        message, subject = self.deliver('before-restart')
        initial = self.assert_history(subject, [('wouldPerform', True)])
        self.assertEqual(self.mail_state(message), [('INBOX', False)])
        stopped, _ = self.request('PUT', self.route + '/activity', {'active': False}, expected=200)
        self.assertEqual(stopped['status'], 'notConnected')
        self.request('POST', self.route + '/dry-run/reprocess', expected=202)
        stop_backend(self.backend)
        self.start_backend()
        saved = self.connection()
        self.assertEqual((saved['status'], saved['dryRun']), ('notConnected', True))
        self.assertEqual(self.assert_history(subject, [('wouldPerform', True)]), initial)
        self.assertEqual(self.mail_state(message), [('INBOX', False)])
        self.assertTrue(self.mode(True)['dryRun'])

        saved, _ = self.request('PUT', self.route + '/activity', {'active': True}, expected=200)
        self.assertTrue(saved['dryRun'])
        previews = self.assert_history(subject, [('wouldPerform', True), ('wouldPerform', True)])
        self.assertEqual(self.mail_state(message), [('INBOX', False)])
        self.assertFalse(self.mode(False)['dryRun'])
        wait_for('the enforcement action', lambda: self.mail_state(message) == [('INBOX', True)])
        history = self.assert_history(subject, [('performed', False), ('wouldPerform', True), ('wouldPerform', True)])
        self.assertEqual(history[1:], previews)

    def test_rejected_setting_keeps_preview_mode_and_candidates(self):
        disabled, _ = self.request('POST', self.route + '/dry-run/reprocess', expected=409)
        self.assertIn('dry run', disabled['message'].lower())
        invalid, _ = self.request('PUT', self.route + '/dry-run', {'enabled': 'true'}, expected=422)
        self.assertEqual([issue['path'] for issue in invalid['issues']], ['/enabled'])
        self.assertTrue(self.mode(True)['dryRun'])
        first, first_subject = self.deliver('before-rejected-setting')
        self.assert_history(first_subject, [('wouldPerform', True)])
        self.assertEqual(self.mail_state(first), [('INBOX', False)])

        database = sqlite3.connect(self.database_path)
        self.addCleanup(database.close)
        with database:
            database.execute('''
                CREATE TRIGGER reject_dry_run BEFORE UPDATE OF dry_run ON connections
                BEGIN SELECT RAISE(ABORT, 'test dry-run setting failure'); END
            ''')
        failed = self.mode(False, expected=503)
        self.assertIn('dry-run request', failed['message'].lower())
        self.assertTrue(self.connection()['dryRun'])
        second, second_subject = self.deliver('after-rejected-setting')
        self.assert_history(second_subject, [('wouldPerform', True)])
        for message in (first, second):
            self.assertEqual(self.mail_state(message), [('INBOX', False)])

        with database:
            database.execute('DROP TRIGGER reject_dry_run')
        self.assertFalse(self.mode(False)['dryRun'])
        for message, subject in [(first, first_subject), (second, second_subject)]:
            wait_for(f'{subject} to be marked read', lambda: self.mail_state(message) == [('INBOX', True)])
            self.assert_history(subject, [('performed', False), ('wouldPerform', True)])
