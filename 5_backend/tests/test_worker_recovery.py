"""Verifies BT 020 through BT 023, BT 047, BT 048 and BT 056 in 2_backend-tests/."""

from concurrent.futures import ThreadPoolExecutor, wait
from http.client import HTTPConnection
import json
from pathlib import Path
import sqlite3
import tempfile
from threading import Event
import unittest
from urllib.parse import urlsplit

from backend_support import (
    Fixture, PASSWORD, USERNAME, get_json, post_json, request_json, rule_draft, send_json, start_backend,
    start_backend_process, stop_backend, wait_for,
)
from relay import ImapRelay
from test_decision_timeout import DeciderFixture


READ_INVOICES = dict(
    title='Read invoices', position=1, continueAfterMatch=False, match='all',
    conditions=[dict(kind='text', field='subject', comparison='contains', value='invoice')],
    actions=dict(markAsRead=True),
)


def deliver(mailbox, marker):
    message = f'{marker}@example.test'
    mailbox.request('deliver', messages=[dict(id=message, subject='invoice', body=marker)])
    return message


def locations(mailbox, message):
    copies = mailbox.request('inspect', ids=[message])[message]
    return [(copy['folder'], copy['read']) for copy in copies]


def wait_for_read(mailbox, message):
    wait_for(f'{message} to become read in INBOX', lambda: locations(mailbox, message) == [('INBOX', True)])


def save_rule(address, connection_id, rule=READ_INVOICES, *, replay=False):
    url = f'{address}/api/connections/{connection_id}/rules'
    with post_json(url, dict(rule=rule, applyToExistingInboxMail=replay)) as response:
        if response.status == 201:
            return
        if response.status != 202:
            raise AssertionError(f'Unexpected rule save response: {response.status}')
        queued = response.headers['Location']
    wait_for('the queued rule save', lambda: get_json(f'{address}{queued}')['status'] == 'saved')


def log_since(path, offset, *messages):
    with path.open('rb') as log:
        log.seek(offset)
        updates = log.read()
    return any(message in updates for message in messages)


class WorkerRecoveryTest(unittest.TestCase):
    def scratch(self):
        directory = tempfile.TemporaryDirectory(prefix='aimap-worker-recovery-')
        self.addCleanup(directory.cleanup)
        return Path(directory.name)

    def mailbox(self):
        mailbox = Fixture()
        self.addCleanup(mailbox.close)
        return mailbox

    def relay(self, mailbox):
        relay = ImapRelay(mailbox.port)
        self.addCleanup(relay.close)
        return relay

    def connect(self, address, mailbox, name):
        draft = dict(
            displayName=name, serverAddress='127.0.0.1', port=mailbox.port,
            security='unencrypted', useLogin=True, username=USERNAME, password=PASSWORD,
        )
        with post_json(f'{address}/api/connections', draft) as response:
            self.assertEqual(response.status, 201)
            saved = json.load(response)
            self.assertEqual(saved['status'], 'connected')
            return saved

    def test_service_restart_recovers_active_account_and_preserves_manual_stop(self):
        directory = self.scratch()
        active_mailbox = self.mailbox()
        stopped_mailbox = self.mailbox()
        _, address, _, backend = start_backend_process(self, directory)
        active = self.connect(address, active_mailbox, 'Active account')
        stopped = self.connect(address, stopped_mailbox, 'Stopped account')
        for account in (active, stopped):
            save_rule(address, account['id'])
        original = deliver(active_mailbox, 'before-restart')
        wait_for_read(active_mailbox, original)
        wait_for_read(active_mailbox, deliver(active_mailbox, 'before-restart-confirmation'))
        active_rules = get_json(f'{address}/api/connections/{active["id"]}/rules')
        stopped_rules = get_json(f'{address}/api/connections/{stopped["id"]}/rules')
        self.assertEqual([record['rule']['title'] for record in active_rules], ['Read invoices'])
        self.assertEqual([record['rule']['title'] for record in stopped_rules], ['Read invoices'])
        with send_json('PUT', f'{address}/api/connections/{stopped["id"]}/activity', {'active': False}) as response:
            self.assertEqual(json.load(response)['status'], 'notConnected')
        wait_for('the stopped mailbox session to close', lambda: stopped_mailbox.request('counters')['sessions'] == 0)
        stopped_attempts = stopped_mailbox.request('counters')['attempts']

        stop_backend(backend)
        wait_for('the old active mailbox session to close', lambda: active_mailbox.request('counters')['sessions'] == 0)
        active_mailbox.request('setOnline', online=False)
        active_mailbox.request('setRead', message=original, read=False)
        backlog = deliver(active_mailbox, 'while-restarting')
        parked = deliver(stopped_mailbox, 'while-stopped')

        _, recovered, _ = start_backend(self, directory)
        accounts = {item['id']: item for item in get_json(f'{recovered}/api/connections')}
        self.maxDiff = None
        self.assertEqual(accounts, {
            active['id']: {**active, 'status': 'reconnecting'},
            stopped['id']: {**stopped, 'status': 'notConnected'},
        })
        self.assertEqual(get_json(f'{recovered}/api/connections/{active["id"]}/rules'), active_rules)
        self.assertEqual(get_json(f'{recovered}/api/connections/{stopped["id"]}/rules'), stopped_rules)
        active_mailbox.request('setOnline', online=True)
        wait_for_read(active_mailbox, backlog)
        wait_for_read(active_mailbox, deliver(active_mailbox, 'after-restart'))
        self.assertEqual({item['displayName']: item['status'] for item in get_json(f'{recovered}/api/connections')}, {
            'Active account': 'connected', 'Stopped account': 'notConnected',
        })
        self.assertEqual(active_mailbox.request('counters')['watchers'], 1)
        self.assertEqual(stopped_mailbox.request('counters')['attempts'], stopped_attempts)
        self.assertEqual(locations(active_mailbox, original), [('INBOX', False)])
        self.assertEqual(locations(stopped_mailbox, parked), [('INBOX', False)])

    def test_recovers_after_rejecting_the_reconnecting_state_write(self):
        directory = self.scratch()
        mailbox = self.mailbox()
        relay = self.relay(mailbox)
        path, address, output = start_backend(self, directory)
        saved = self.connect(address, relay, 'Reconnecting-state recovery')
        save_rule(address, saved['id'])
        first = deliver(mailbox, 'before-reconnecting-state-failure')
        wait_for_read(mailbox, first)
        database = sqlite3.connect(path)
        self.addCleanup(database.close)
        wait_for('the earlier write to settle', lambda: database.execute(
            'SELECT outcome FROM processing_history WHERE connection_id = ?', (saved['id'],),
        ).fetchall() == [('processed',)])
        wait_for('an established inbox watcher', lambda: mailbox.request('counters')['watchers'] == 1)
        database.executescript(f"""
            CREATE TRIGGER reject_reconnecting BEFORE UPDATE OF state ON connections
            WHEN NEW.id = '{saved["id"]}' AND NEW.state = 'reconnecting'
            BEGIN SELECT RAISE(ABORT, 'transient reconnecting-state write failure'); END;
        """)
        offset = output.stat().st_size
        relay.refuse_connections.set()
        relay.close_watcher()
        waiting = deliver(mailbox, 'during-reconnecting-state-failure')
        wait_for('the rejected write or a new connection attempt while the fault is active', lambda: (
            relay.refused_connection.is_set()
            or log_since(output, offset, b'Could not update the active IMAP connection state. Retrying.')
        ))
        database.execute('DROP TRIGGER reject_reconnecting')
        wait_for('the active connection to report reconnecting while offline', lambda: (
            get_json(f'{address}/api/connections')[0]['status'] == 'reconnecting'
        ))
        relay.refuse_connections.clear()
        self.verify_connected_sorting(mailbox, address, waiting)

    def test_recovers_after_rejecting_the_catchup_boundary_write(self):
        directory = self.scratch()
        mailbox = self.mailbox()
        path, address, _ = start_backend(self, directory)
        saved = self.connect(address, mailbox, 'Catch-up boundary recovery')
        save_rule(address, saved['id'])
        wait_for_read(mailbox, deliver(mailbox, 'before-catchup-failure'))
        database = sqlite3.connect(path)
        self.addCleanup(database.close)
        # This single-statement write rolls back the state change but retains the audit insert on FAIL.
        database.executescript(f"""
            CREATE TABLE rejected_catchup_write (connection_id TEXT NOT NULL);
            CREATE TRIGGER reject_one_catchup_write BEFORE UPDATE OF state ON connections
            WHEN NEW.id = '{saved["id"]}' AND NEW.state = 'connected'
              AND NOT EXISTS (SELECT 1 FROM rejected_catchup_write)
            BEGIN
                INSERT INTO rejected_catchup_write VALUES (NEW.id);
                SELECT RAISE(FAIL, 'transient catch-up write failure');
            END;
        """)
        mailbox.request('setOnline', online=False)
        waiting = deliver(mailbox, 'during-catchup-failure')
        wait_for('the active connection to report reconnecting while offline', lambda: (
            get_json(f'{address}/api/connections')[0]['status'] == 'reconnecting'
        ))
        mailbox.request('setOnline', online=True)
        wait_for('the catch-up boundary rejection', lambda: database.execute(
            'SELECT connection_id FROM rejected_catchup_write',
        ).fetchall() == [(saved['id'],)])
        self.verify_connected_sorting(mailbox, address, waiting)

    def verify_connected_sorting(self, mailbox, address, waiting):
        wait_for('the active connection to recover from the rejected write', lambda: (
            get_json(f'{address}/api/connections')[0]['status'] == 'connected'
        ))
        wait_for_read(mailbox, waiting)
        wait_for('the recovered inbox watcher', lambda: mailbox.request('counters')['watchers'] == 1)
        wait_for_read(mailbox, deliver(mailbox, 'after-storage-recovery'))

    def test_settled_rule_replay_recovers_without_another_decision(self):
        directory = self.scratch()
        mailbox = self.mailbox()
        decider = DeciderFixture()
        self.addCleanup(decider.close)
        path, address, output = start_backend(self, directory, AIMAP_DECIDER_URL=decider.url)
        saved = self.connect(address, mailbox, 'Rule replay recovery')
        first_marker, next_marker, fresh_marker = 'older-invoice', 'later-invoice', 'fresh-invoice'
        first = deliver(mailbox, first_marker)
        second = deliver(mailbox, next_marker)
        database = sqlite3.connect(path)
        self.addCleanup(database.close)
        wait_for('both original invoices to be recorded as processed', lambda: database.execute(
            'SELECT uid, outcome FROM processing_history WHERE connection_id = ? ORDER BY uid', (saved['id'],),
        ).fetchall() == [(1, 'processed'), (2, 'processed')])

        question = 'Is this invoice approved?'
        hold = decider.request('hold', marker=first_marker, question=question)
        for marker in (first_marker, next_marker, fresh_marker):
            decider.request('answer', marker=marker, question=question, decision=True)
        rule = {**READ_INVOICES, 'conditions': [
            dict(kind='trueOrFalse', question=question, minimumConfidencePercent=80),
        ]}
        save_rule(address, saved['id'], rule, replay=True)
        wait_for('the first replay question', lambda: decider.request('pending', hold=hold))
        database.executescript('''
            CREATE TRIGGER reject_first_retirement BEFORE DELETE ON rule_replay_messages WHEN OLD.uid = 1
            BEGIN SELECT RAISE(ABORT, 'transient replay retirement failure'); END;
        ''')
        offset = output.stat().st_size
        decider.request('release', hold=hold, decision=False)

        # Release the transactional fault after the attempt. The assertions use mail and the decision fixture.
        wait_for('the attempted replay retirement to be rejected', lambda: log_since(
            output, offset, b'Retrying the sorting outcome write.', b'Reopening INBOX to catch up.',
        ))
        database.execute('DROP TRIGGER reject_first_retirement')
        wait_for_read(mailbox, deliver(mailbox, fresh_marker))
        wait_for_read(mailbox, second)
        requests = decider.request('observe', marker=first_marker, question=question)['count']
        self.assertEqual((requests, locations(mailbox, first)), (1, [('INBOX', False)]))

    def hold_issued_read(self):
        directory = self.scratch()
        mailbox = self.mailbox()
        relay = self.relay(mailbox)
        _, address, _ = start_backend(self, directory)
        saved = self.connect(address, relay, 'In-flight read')
        save_rule(address, saved['id'])
        wait_for('an established inbox watcher', lambda: mailbox.request('counters')['watchers'] == 1)
        relay.hold_read.set()
        message = deliver(mailbox, 'held-read-reply')
        self.assertTrue(relay.read_held.wait(timeout=5), 'No read command reached the relay')
        wait_for_read(mailbox, message)
        return mailbox, relay, address, saved['id'], message

    def test_stop_acknowledges_disconnection_with_a_read_reply_held(self):
        mailbox, relay, address, connection_id, message = self.hold_issued_read()
        path = f'/api/connections/{connection_id}/activity'
        sent = Event()

        def stop():
            client = HTTPConnection(urlsplit(address).netloc, timeout=5)
            try:
                client.request('PUT', path, b'{"active":false}', {'Content-Type': 'application/json'})
                sent.set()
                with client.getresponse() as response:
                    return response.status, json.load(response)
            finally:
                client.close()

        with ThreadPoolExecutor(max_workers=1) as executor:
            stopped = executor.submit(stop)
            try:
                self.assertTrue(sent.wait(timeout=5), 'The Stop request was not sent')
                completed, _ = wait([stopped], timeout=0.5)
                if completed:
                    self.assertEqual(stopped.result()[0], 200)
                    self.assertTrue(relay.abandoned_read.wait(timeout=0.15), (
                        'Stop replied while the held IMAP command session was still open'
                    ))
            finally:
                relay.release_read.set()
            status, connection = stopped.result(timeout=5)
        self.assertEqual((status, connection['status']), (200, 'notConnected'))
        wait_for('both mailbox sessions to close', lambda: mailbox.request('counters')['sessions'] == 0)
        self.assertEqual(locations(mailbox, message), [('INBOX', True)])
        with send_json('PUT', f'{address}{path}', {'active': True}) as response:
            self.assertEqual(json.load(response)['status'], 'connected')
        wait_for_read(mailbox, deliver(mailbox, 'after-restarting-from-stop'))

    def test_watch_loss_reports_reconnecting_with_a_read_reply_held(self):
        mailbox, relay, address, _, message = self.hold_issued_read()
        relay.refuse_connections.set()
        relay.close_watcher()
        try:
            wait_for('reconnecting to be reported while the IMAP reply is held', lambda: (
                get_json(f'{address}/api/connections')[0]['status'] == 'reconnecting'
            ))
        finally:
            relay.release_read.set()
            relay.refuse_connections.clear()
        wait_for('the mailbox watcher to reconnect', lambda: mailbox.request('counters')['watchers'] == 1)
        wait_for('the active connection to report connected again', lambda: (
            get_json(f'{address}/api/connections')[0]['status'] == 'connected'
        ))
        wait_for_read(mailbox, deliver(mailbox, 'after-watch-reconnect'))
        self.assertEqual(locations(mailbox, message), [('INBOX', True)])

    def test_stop_skips_a_read_while_its_preparatory_reply_is_held(self):
        mailbox, relay, address, route, message = self.hold_preparatory_flags()
        with ThreadPoolExecutor(max_workers=1) as executor:
            stop = executor.submit(request_json, address, 'PUT', f'{route}/activity', {'active': False})
            try:
                wait([stop], timeout=0.5)
            finally:
                relay.release_flags.set()
            status, saved, _ = stop.result(timeout=5)
        self.assertEqual((status, saved['status']), (200, 'notConnected'))
        self.assert_skipped_read(mailbox, message, address, route, 'stopped')
        status, saved, _ = request_json(address, 'PUT', f'{route}/activity', {'active': True})
        self.assertEqual((status, saved['status']), (200, 'connected'))
        wait_for_read(mailbox, message)

    def test_watch_loss_skips_a_read_while_its_preparatory_reply_is_held(self):
        for replay in (False, True):
            with self.subTest(replay=replay):
                mailbox, relay, address, route, message = self.hold_preparatory_flags(replay=replay)
                relay.refuse_connections.set()
                relay.close_watcher()
                try:
                    try:
                        wait_for('reconnecting while the flag reply is held', lambda: (
                            get_json(f'{address}/api/connections')[0]['status'] == 'reconnecting'
                        ))
                    finally:
                        relay.release_flags.set()
                    self.assert_skipped_read(mailbox, message, address, route, 'interrupted')
                finally:
                    relay.refuse_connections.clear()
                if not replay:
                    wait_for_read(mailbox, message)

    def hold_preparatory_flags(self, *, replay=False):
        mailbox = self.mailbox()
        relay = self.relay(mailbox)
        database_path, address, _ = start_backend(self, self.scratch())
        connection = self.connect(address, relay, 'Held flag preflight')
        route = f'/api/connections/{connection["id"]}'
        relay.hold_flags.set()
        if replay:
            message = deliver(mailbox, 'held-replay-flags')
            with sqlite3.connect(database_path) as database:
                wait_for('the replay message to become eligible', lambda: database.execute(
                    'SELECT 1 FROM processing_history WHERE connection_id = ? AND outcome = ?',
                    (connection['id'], 'processed'),
                ).fetchone())
            save_rule(address, connection['id'], replay=True)
        else:
            save_rule(address, connection['id'])
            message = deliver(mailbox, 'held-preparatory-flags')
        self.assertTrue(relay.flags_held.wait(timeout=5), 'No preparatory flag fetch reached the relay')
        self.assertEqual(locations(mailbox, message), [('INBOX', False)])
        return mailbox, relay, address, route, message

    def assert_skipped_read(self, mailbox, message, address, route, reason):
        self.assertEqual(locations(mailbox, message), [('INBOX', False)])
        entries = wait_for('the recorded skip', lambda: get_json(f'{address}{route}/action-history'))
        self.assertEqual([(action['action'], action['outcome']) for action in entries], [('markAsRead', 'skipped')])
        self.assertIn(reason, entries[0]['reason'].lower())

    def test_a_confirmed_destination_completes_the_sole_move_action(self):
        mailbox = self.mailbox()
        database_path, address, diagnostics = start_backend(self, self.scratch())
        connection = self.connect(address, mailbox, 'Confirmed destination')
        route = f'/api/connections/{connection["id"]}'
        save_rule(address, connection['id'], rule_draft('File invoices', actions={'moveToFolder': 'Archive'}))
        message_id = 'completed-concurrent-move@example.test'
        mailbox.request('moveDuringMove', message=message_id, folder='Archive')
        mailbox.request('deliver', messages=[dict(id=message_id, subject='invoice for Archive')])
        entries = wait_for('the recorded move', lambda: get_json(f'{address}{route}/action-history'))
        self.assertEqual(locations(mailbox, message_id), [('Archive', False)])
        self.assertEqual([(action['action'], action['outcome']) for action in entries], [('move', 'alreadyDone')])
        with sqlite3.connect(database_path) as database:
            self.assertEqual(database.execute(
                'SELECT outcome FROM processing_history WHERE connection_id = ?', (connection['id'],),
            ).fetchall(), [('processed',)])
        self.assertNotIn('Could not sort IMAP message', diagnostics.read_text())

    def test_reconnects_when_move_confirmation_loses_the_command_session(self):
        for refuse in (False, True):
            with self.subTest(refuse=refuse):
                self.verify_submitted_move_interruption(refuse)

    def verify_submitted_move_interruption(self, refuse):
        mailbox = self.mailbox()
        relay = self.relay(mailbox)
        _, address, diagnostics = start_backend(self, self.scratch())
        connection = self.connect(address, relay, 'Move confirmation contact loss')
        route = f'/api/connections/{connection["id"]}'
        save_rule(address, connection['id'], rule_draft('File invoices', actions={'moveToFolder': 'Archive'}))
        first = deliver(mailbox, 'establish-move-session')
        wait_for('the first recorded move', lambda: get_json(f'{address}{route}/action-history'))
        self.assertEqual(locations(mailbox, first), [('Archive', False)])

        message_id = 'move-confirmation-contact-loss@example.test'
        subject = 'invoice with unconfirmed move'
        mailbox.request('moveDuringMove', message=message_id, folder='Archive')
        if refuse:
            relay.refuse_archive_select.set()
        else:
            relay.refuse_connections.set()
            relay.drop_archive_select.set()
        try:
            mailbox.request('deliver', messages=[dict(id=message_id, subject=subject)])
            archive_select = relay.archive_select_refused if refuse else relay.archive_select_dropped
            self.assertTrue(archive_select.wait(timeout=5))
            self.assertEqual(locations(mailbox, message_id), [('Archive', False)])
            if not refuse:
                wait_for('reconnecting after the lookup disconnects', lambda: (
                    get_json(f'{address}/api/connections')[0]['status'] == 'reconnecting'
                ))
            action = self.wait_for_record(address, route, subject)
            self.assertEqual(action['outcome'], 'failed')
            self.assertIn('confirm', action['reason'])
            if refuse:
                self.assertEqual(get_json(f'{address}/api/connections')[0]['status'], 'connected')
                self.assertIn('Could not confirm the move', diagnostics.read_text())
        finally:
            relay.refuse_connections.clear()
            relay.drop_archive_select.clear()
            relay.refuse_archive_select.clear()
        later = deliver(mailbox, 'move-after-confirmation-drop')
        wait_for('the later invoice to be filed', lambda: locations(mailbox, later) == [('Archive', False)])

    def test_reconnects_when_verifying_a_move_that_was_never_attempted(self):
        for failure in ('drop', 'hold', 'refuse'):
            with self.subTest(failure=failure):
                self.verify_unattempted_move_interruption(failure)

    def verify_unattempted_move_interruption(self, failure):
        mailbox = self.mailbox()
        relay = self.relay(mailbox)
        decider = DeciderFixture()
        self.addCleanup(decider.close)
        _, address, diagnostics = start_backend(self, self.scratch(), AIMAP_DECIDER_URL=decider.url)
        connection = self.connect(address, relay, 'Skipped move confirmation contact loss')
        route = f'/api/connections/{connection["id"]}'
        rule = rule_draft('File invoices', actions={'moveToFolder': 'Archive'})
        save_rule(address, connection['id'], {**rule, 'continueAfterMatch': True})
        first = deliver(mailbox, 'establish-skipped-move-session')
        wait_for('the first recorded move', lambda: get_json(f'{address}{route}/action-history'))
        self.assertEqual(locations(mailbox, first), [('Archive', False)])

        question = 'Is this invoice approved?'
        condition = dict(kind='trueOrFalse', question=question, minimumConfidencePercent=80)
        save_rule(address, connection['id'], rule_draft('Read approved', position=2, condition=condition))
        marker = 'interrupted-confirmation-for-an-external-move'
        pending = decider.request('hold', marker=marker, question=question)
        message_id = f'{marker}@example.test'
        subject = 'invoice moved by another client'
        mailbox.request('deliver', messages=[dict(id=message_id, subject=subject, body=marker)])
        wait_for('the pending later rule', lambda: decider.request('pending', hold=pending))
        mailbox.request('move', message=message_id, folder='Archive')
        if failure != 'refuse':
            relay.refuse_connections.set()
        if failure == 'drop':
            relay.drop_archive_select.set()
        elif failure == 'hold':
            relay.hold_archive_select.set()
        else:
            relay.refuse_archive_select.set()
        try:
            decider.request('release', hold=pending, decision=False)
            if failure == 'drop':
                self.assertTrue(relay.archive_select_dropped.wait(timeout=5))
            elif failure == 'hold':
                self.assertTrue(relay.archive_select_held.wait(timeout=5))
                relay.close_watcher()
            else:
                self.assertTrue(relay.archive_select_refused.wait(timeout=5))
            self.assertEqual(locations(mailbox, message_id), [('Archive', False)])
            if failure != 'refuse':
                wait_for('reconnecting after the lookup disconnects', lambda: (
                    get_json(f'{address}/api/connections')[0]['status'] == 'reconnecting'
                ))
            relay.release_archive_select.set()
            action = self.wait_for_record(address, route, subject)
            self.assertEqual((action['action'], action['outcome']), ('move', 'skipped'))
            self.assertIn('interrupted' if failure == 'hold' else 'inbox', action['reason'])
            if failure == 'refuse':
                self.assertEqual(get_json(f'{address}/api/connections')[0]['status'], 'connected')
                self.assertNotIn('Could not sort IMAP message', diagnostics.read_text())
        finally:
            relay.refuse_connections.clear()
            relay.drop_archive_select.clear()
            relay.refuse_archive_select.clear()
            relay.release_archive_select.set()
        later = 'move-after-skipped-confirmation-drop'
        decider.request('answer', marker=later, question=question, decision=False)
        later_id = deliver(mailbox, later)
        wait_for('the later invoice to be filed', lambda: locations(mailbox, later_id) == [('Archive', False)])

    def wait_for_record(self, address, route, subject):
        return wait_for('the recorded move', lambda: next((
            item for item in get_json(f'{address}{route}/action-history') if item['subject'] == subject
        ), None))

    def test_stop_during_preview_destination_check(self):
        mailbox = self.mailbox()
        relay = self.relay(mailbox)
        decider = DeciderFixture()
        self.addCleanup(decider.close)
        _, address, _ = start_backend(self, self.scratch(), AIMAP_DECIDER_URL=decider.url)
        connection = self.connect(address, relay, 'Held preview destination check')
        connection_id = connection['id']
        route = f'/api/connections/{connection_id}'
        filing = rule_draft('File invoices', actions={'moveToFolder': 'Archive'})
        save_rule(address, connection_id, {**filing, 'continueAfterMatch': True})
        question = 'Is this invoice approved?'
        condition = dict(kind='trueOrFalse', question=question, minimumConfidencePercent=80)
        save_rule(address, connection_id, rule_draft('Read approved', position=2, condition=condition))
        status, saved, _ = request_json(address, 'PUT', f'{route}/dry-run', {'enabled': True})
        self.assertEqual((status, saved['dryRun']), (200, True))

        marker = 'stopped-preview-destination-check'
        hold = decider.request('hold', marker=marker, question=question)
        message = deliver(mailbox, marker)
        wait_for('the pending later rule', lambda: decider.request('pending', hold=hold))
        mailbox.request('move', message=message, folder='Archive')
        relay.hold_archive_select.set()
        with ThreadPoolExecutor(max_workers=1) as executor:
            try:
                decider.request('release', hold=hold, decision=False)
                self.assertTrue(relay.archive_select_held.wait(timeout=5), 'No preview destination check reached the relay')
                stop = executor.submit(request_json, address, 'PUT', f'{route}/activity', {'active': False})
                completed, _ = wait([stop], timeout=3)
                self.assertIn(stop, completed, 'Stop waited for the held preview reply')
                status, saved, _ = stop.result()
                self.assertEqual((status, saved['status']), (200, 'notConnected'))
                wait_for('AIMAP to disconnect while the confirmation reply is held', lambda: (
                    mailbox.request('counters')['sessions'] == 0
                ))
            finally:
                relay.release_archive_select.set()

        entries = wait_for('the recorded preview', lambda: get_json(f'{address}{route}/action-history'))
        entry, = entries
        self.assertEqual((entry['action'], entry['outcome'], entry['dryRun']), ('move', 'skipped', True))
        self.assertIn('stopped', entry['reason'].lower())
        self.assertEqual(locations(mailbox, message), [('Archive', False)])
