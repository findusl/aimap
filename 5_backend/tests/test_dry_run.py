"""Verify BT 052 through BT 055 and BT 057 in 2_backend-tests/."""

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
        self.mailbox = Fixture(uidValidity=81)
        self.addCleanup(self.mailbox.close)
        self.start_backend()
        saved, _ = self.request('POST', CONNECTIONS, connection_draft(self.mailbox), expected=201)
        self.assertFalse(saved['dryRun'])
        self.assertEqual(saved['status'], 'connected')
        self.route = f'{CONNECTIONS}/{saved["id"]}'
        self.rule_id = self.save_rule('POST', self.route + '/rules', rule_draft('Read invoices'))['id']

    def start_backend(self):
        self.database_path, self.address, _, self.backend = start_backend_process(self, self.directory)

    def save_rule(self, method, route, rule, *, apply_existing=False):
        status, result, headers = request_json(self.address, method, route, {
            'rule': rule, 'applyToExistingInboxMail': apply_existing,
        })
        if status != 202:
            self.assertIn(status, (200, 201))
            return result

        def saved():
            result, _ = self.request('GET', headers['Location'], expected=200)
            return result['rule'] if result['status'] == 'saved' else None

        return wait_for('the queued rule save', saved)

    def mode(self, enabled, *, expected=200):
        return self.request('PUT', self.route + '/dry-run', {'enabled': enabled}, expected=expected)[0]

    def connection(self):
        connections, _ = self.request('GET', CONNECTIONS, expected=200)
        self.assertEqual(len(connections), 1)
        return connections[0]

    def deliver(self, marker, mailbox=None):
        subject = f'invoice {marker}'
        message = f'{marker}@example.test'
        (mailbox or self.mailbox).request('deliver', messages=[dict(id=message, subject=subject)])
        return message, subject

    def mail_state(self, message, mailbox=None):
        copies = (mailbox or self.mailbox).request('inspect', ids=[message])[message]
        return [(row['folder'], row['read']) for row in copies]

    def history(self, subject, count):
        def matching_history():
            entries, _ = self.request('GET', self.route + '/action-history', expected=200)
            matches = [row for row in entries if row['subject'] == subject]
            return matches if len(matches) >= count else None

        entries = wait_for(f'{subject} to have its recorded actions', matching_history)
        self.assertEqual(len(entries), count)
        return entries

    def assert_history(self, subject, outcomes):
        entries = self.history(subject, len(outcomes))
        self.assertEqual([(entry['outcome'], entry['dryRun']) for entry in entries], outcomes)
        self.assertTrue(all(entry['action'] == 'markAsRead' and entry['ruleTitle'] == 'Read invoices' for entry in entries))
        return entries

    def reject_history(self):
        database = sqlite3.connect(self.database_path)
        self.addCleanup(database.close)
        with database:
            database.execute('''
                CREATE TRIGGER reject_action_history BEFORE INSERT ON action_history
                BEGIN SELECT RAISE(ABORT, 'test action history failure'); END
            ''')
        return database

    def wait_for_staged_outcome(self, database):
        wait_for('the settled preview to be staged', lambda: database.execute(
            'SELECT EXISTS (SELECT 1 FROM pending_sorting_outcomes)'
        ).fetchone()[0])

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

    def test_staged_preview_cannot_seed_replacement_mailbox_with_the_same_uid(self):
        self.assertTrue(self.mode(True)['dryRun'])
        replacement = Fixture(uidValidity=81)
        self.addCleanup(replacement.close)
        database = self.reject_history()
        old, old_subject = self.deliver('from-original-mailbox')
        self.wait_for_staged_outcome(database)
        self.assertEqual(self.mail_state(old), [('INBOX', False)])

        stopped, _ = self.request('PUT', self.route + '/activity', {'active': False}, expected=200)
        self.assertEqual(stopped['status'], 'notConnected')
        edited, _ = self.request('PUT', self.route, connection_draft(replacement), expected=200)
        self.assertEqual((edited['status'], edited['dryRun']), ('notConnected', True))
        current, current_subject = self.deliver('from-replacement-mailbox', replacement)
        with database:
            database.execute('DROP TRIGGER reject_action_history')
        self.request('PUT', self.route + '/activity', {'active': True}, expected=200)
        self.assert_history(old_subject, [('wouldPerform', True)])
        self.assert_history(current_subject, [('wouldPerform', True)])
        self.assertEqual(self.mail_state(current, replacement), [('INBOX', False)])

        self.assertFalse(self.mode(False)['dryRun'])
        wait_for('the current invoice to be marked read', lambda: self.mail_state(current, replacement) == [('INBOX', True)])
        self.assertEqual(self.mail_state(old), [('INBOX', False)])
        self.assert_history(current_subject, [('performed', False), ('wouldPerform', True)])
        self.assert_history(old_subject, [('wouldPerform', True)])

    def test_preview_resumes_after_replacing_active_mailbox_with_the_same_uid(self):
        self.assertTrue(self.mode(True)['dryRun'])
        original, original_subject = self.deliver('before-active-edit')
        preview = self.assert_history(original_subject, [('wouldPerform', True)])
        replacement = Fixture(uidValidity=81)
        self.addCleanup(replacement.close)
        current, current_subject = self.deliver('after-active-edit', replacement)

        edited, _ = self.request('PUT', self.route, connection_draft(replacement), expected=200)
        self.assertEqual((edited['status'], edited['dryRun']), ('connected', True))
        self.assert_history(current_subject, [('wouldPerform', True)])
        self.assertEqual(self.mail_state(current, replacement), [('INBOX', False)])
        self.assertEqual(self.assert_history(original_subject, [('wouldPerform', True)]), preview)

        self.assertFalse(self.mode(False)['dryRun'])
        wait_for('the replacement invoice to become read', lambda: (
            self.mail_state(current, replacement) == [('INBOX', True)]
        ))
        self.assert_history(current_subject, [('performed', False), ('wouldPerform', True)])
        self.assertEqual(self.mail_state(original), [('INBOX', False)])
        self.assertEqual(self.assert_history(original_subject, [('wouldPerform', True)]), preview)

    def test_settled_opted_in_preview_is_recovered_once_before_enforcement(self):
        invoice, subject = self.deliver('before-opted-in-edit')
        wait_for('the ordinary read action', lambda: self.mail_state(invoice) == [('INBOX', True)])
        original, = self.assert_history(subject, [('performed', False)])
        self.assertTrue(self.mode(True)['dryRun'])
        database = self.reject_history()
        filing = rule_draft('File invoices', actions={'moveToFolder': 'Archive'})
        self.save_rule('POST', f'{self.route}/rules/{self.rule_id}', filing, apply_existing=True)
        self.wait_for_staged_outcome(database)
        self.assertEqual(self.mail_state(invoice), [('INBOX', True)])
        self.request('PUT', self.route + '/activity', {'active': False}, expected=200)
        stop_backend(self.backend)
        self.start_backend()
        with database:
            database.execute('DROP TRIGGER reject_action_history')
        self.assertEqual((self.connection()['status'], self.connection()['dryRun']), ('notConnected', True))
        history = self.history(subject, 2)
        preview, earlier = history
        self.assertEqual(earlier, original)
        self.assertEqual((preview['outcome'], preview['action'], preview['dryRun']), ('wouldPerform', 'move', True))

        self.request('PUT', self.route + '/activity', {'active': True}, expected=200)
        later, later_subject = self.deliver('control-after-restart')
        self.assertEqual(self.history(later_subject, 1)[0]['outcome'], 'wouldPerform')
        self.assertEqual(self.history(subject, 2), history)
        self.assertEqual(self.mail_state(invoice), [('INBOX', True)])
        self.assertEqual(self.mail_state(later), [('INBOX', False)])

        self.assertFalse(self.mode(False)['dryRun'])
        for message, read in [(invoice, True), (later, False)]:
            wait_for('the invoice to arrive in Archive', lambda: self.mail_state(message) == [('Archive', read)])
        applied, *kept = self.history(subject, 3)
        self.assertEqual((applied['outcome'], applied['action'], applied['dryRun']), ('performed', 'move', False))
        self.assertEqual(kept, history)
