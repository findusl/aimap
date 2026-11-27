"""Verifies BT 012 through BT 015 in 2_backend-tests/."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import select
import socket
import sqlite3
import tempfile
from threading import Event

from backend_support import (
    CONNECTIONS, Fixture, HttpContractTest, connection_draft, request_json, rule_draft, start_backend, wait_for,
)
from test_decision_timeout import DeciderFixture


QUESTION = 'Is this invoice approved?'
AI_CONDITION = dict(kind='trueOrFalse', question=QUESTION, minimumConfidencePercent=80)


def refuse_greeting(stream):
    stream.sendall(b'* BYE This test mailbox is refusing the connection.\r\n')


class LifecycleContractTest(HttpContractTest):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory(prefix='aimap-http-lifecycle-')
        self.addCleanup(scratch.cleanup)
        self.directory = Path(scratch.name)

    def open_mailbox(self, **settings):
        mailbox = Fixture()
        self.addCleanup(mailbox.close)
        path, self.address, _ = start_backend(self, self.directory, **settings)
        saved, _ = self.request('POST', CONNECTIONS, connection_draft(mailbox), expected=201)
        self.assertEqual(saved['status'], 'connected')
        return mailbox, f'{CONNECTIONS}/{saved["id"]}', path

    def decision_fixture(self):
        decider = DeciderFixture()
        self.addCleanup(decider.close)
        return decider

    def assert_start_failed(self, response, status):
        actual_status, body, _ = response
        self.assertEqual(actual_status, status, body)
        self.assertEqual(body['status'], 'notConnected', body)
        failure = body.get('startFailure', {})
        self.assertIsInstance(failure.get('message'), str, body)
        self.assertTrue(failure['message'].strip(), body)
        self.assertIn(failure['code'], ('noNewMailNotifications', 'unreachable', 'loginFailed', 'other'))
        return body

    def test_overlapping_starts_share_the_pending_attempt_and_its_result(self):
        _, self.address, _ = start_backend(self, self.directory)
        with socket.create_server(('127.0.0.1', 0)) as peer, ThreadPoolExecutor(max_workers=2) as clients:
            peer.settimeout(5)
            draft = dict(
                displayName='Refusing IMAP peer', serverAddress='127.0.0.1', port=peer.getsockname()[1],
                security='unencrypted', useLogin=False,
            )
            created = clients.submit(request_json, self.address, 'POST', CONNECTIONS, draft)
            with peer.accept()[0] as stream:
                try:
                    pending, _ = self.request('GET', CONNECTIONS, expected=200)
                    self.assertEqual(len(pending), 1)
                    self.assertEqual(pending[0]['displayName'], draft['displayName'])
                    self.assertNotIn('startFailure', pending[0])
                    self.assertFalse(created.done(), 'Create returned before the mailbox sent any greeting')
                finally:
                    refuse_greeting(stream)
            saved = self.assert_start_failed(created.result(), 201)
            self.assertEqual(saved['id'], pending[0]['id'])
            activity = f'{CONNECTIONS}/{saved["id"]}/activity'
            first_start = clients.submit(request_json, self.address, 'PUT', activity, {'active': True})
            with peer.accept()[0] as stream:
                submitted = Event()

                def repeat_start():
                    submitted.set()
                    return request_json(self.address, 'PUT', activity, {'active': True})

                second_start = clients.submit(repeat_start)
                self.assertTrue(submitted.wait(2), 'The second HTTP client did not start')
                # Leave the gate closed for both HTTP clients to reach the service.
                replaced = bool(select.select([peer], [], [], 0.75)[0])
                if replaced:
                    with peer.accept()[0] as replacement:
                        refuse_greeting(replacement)
                else:
                    refuse_greeting(stream)
            first_result = first_start.result()
            second_result = second_start.result()
            self.assertFalse(replaced, 'The duplicate Start opened a replacement IMAP socket')
            first = self.assert_start_failed(first_result, 200)
            second = self.assert_start_failed(second_result, 200)
            self.assertEqual(first, second)
            self.assertEqual(first['startFailure'], saved['startFailure'])
            self.assertEqual(self.request('GET', CONNECTIONS, expected=200)[0], [second])

    def test_start_retries_after_the_previous_worker_failed_to_persist_state(self):
        mailbox, connection, path = self.open_mailbox()
        activity = f'{connection}/activity'
        self.request('PUT', activity, {'active': False}, expected=200)
        wait_for('the original watcher to close', lambda: mailbox.request('counters')['sessions'] == 0)
        prior_attempts = mailbox.request('counters')['attempts']
        database = sqlite3.connect(path)
        self.addCleanup(database.close)
        with database:
            database.execute("""CREATE TRIGGER refuse_connected BEFORE UPDATE OF state ON connections
                WHEN NEW.state = 'connected'
                BEGIN SELECT RAISE(ABORT, 'test could not persist the connected state'); END""")
        try:
            _, body, _ = request_json(self.address, 'PUT', activity, {'active': True})
            self.assertNotEqual((body or {}).get('status'), 'connected', body)
            counters = mailbox.request('counters')
            self.assertEqual(counters['attempts'], prior_attempts + 1)
            self.assertEqual(counters['watchers'], 0)
            wait_for('the failed attempt to close its IMAP session', lambda: mailbox.request('counters')['sessions'] == 0)
        finally:
            with database:
                database.execute('DROP TRIGGER refuse_connected')
        started, _ = self.request('PUT', activity, {'active': True}, expected=200)
        self.assertEqual(started['status'], 'connected')
        wait_for('a new inbox watcher', lambda: mailbox.request('counters')['watchers'] == 1)
        self.assertEqual(mailbox.request('counters')['attempts'], prior_attempts + 2)
        self.assertEqual(self.request('GET', CONNECTIONS, expected=200)[0], [started])

    def save_initial_ai_rule(self, rules):
        rule = rule_draft('Read approved invoices', condition=AI_CONDITION)
        status, body, headers = request_json(self.address, 'POST', rules, {'rule': rule})
        if status == 201:
            return body
        self.assertEqual(status, 202, body)
        return self.wait_for_rule_save(headers['Location'])

    def wait_for_rule_save(self, location):
        def saved_rule():
            current, _ = self.request('GET', location, expected=200)
            self.assertIn(current['status'], ('queued', 'saved'), current)
            return current.get('rule') if current['status'] == 'saved' else None

        return wait_for('the completed rule save', saved_rule)

    def test_queued_rule_save_is_readable_while_catchup_waits_for_a_decision(self):
        decider = self.decision_fixture()
        mailbox, connection, _ = self.open_mailbox(AIMAP_DECIDER_URL=decider.url)
        rules = f'{connection}/rules'
        activity = f'{connection}/activity'
        initial = self.save_initial_ai_rule(rules)
        self.request('PUT', activity, {'active': False}, expected=200)
        marker = 'queued-save-invoice'
        hold = decider.request('hold', marker=marker, question=QUESTION)
        mailbox.request('deliver', messages=[dict(id=f'{marker}@example.test', subject='Invoice', body=marker)])
        self.request('PUT', activity, {'active': True}, expected=200)
        wait_for('the held catch-up decision', lambda: decider.request('pending', hold=hold))
        revised = {**initial['rule'], 'title': 'Read approved billing emails'}
        try:
            _, headers = self.request('POST', f'{rules}/{initial["id"]}', {'rule': revised}, expected=202)
            location = headers['Location']
            self.assertEqual(self.request('GET', location, expected=200)[0], {'status': 'queued'})
            self.assertEqual(self.request('GET', rules, expected=200)[0], [initial])
        finally:
            decider.request('release', hold=hold, decision=False)
        result = self.wait_for_rule_save(location)
        self.assertEqual(result, {'id': initial['id'], 'rule': revised})
        self.assertEqual(self.request('GET', rules, expected=200)[0], [result])

    def test_decision_failure_does_not_disrupt_the_mailbox_connection(self):
        decider = self.decision_fixture()
        mailbox, connection, _ = self.open_mailbox(AIMAP_DECIDER_URL=decider.url)
        self.save_initial_ai_rule(f'{connection}/rules')
        watcher = wait_for('the original inbox watcher', lambda: next((
            index + 1 for index, session in enumerate(mailbox.request('connections')) if session['watchingInbox']
        ), 0))
        markers = ['decision-refused', 'decision-approved']
        ids = [f'{marker}@example.test' for marker in markers]
        decider.request('answer', marker=markers[0], question=QUESTION, decision='cannot-answer')
        decider.request('answer', marker=markers[1], question=QUESTION, decision=True)
        mailbox.request('deliver', messages=[
            dict(id=message_id, subject='Invoice', body=marker)
            for marker, message_id in zip(markers, ids, strict=True)
        ])
        states = set()

        def observed_mail():
            entries, _ = self.request('GET', CONNECTIONS, expected=200)
            states.add(entries[0]['status'])
            messages = mailbox.request('inspect', ids=ids)
            return [[(copy['folder'], copy['read']) for copy in messages[message_id]] for message_id in ids]

        def read_second():
            mail = observed_mail()
            return mail if mail[1] == [('INBOX', True)] else None

        mail = wait_for('the second invoice to be read', read_second)
        self.assertEqual(mail, [[('INBOX', False)], [('INBOX', True)]])
        observed = [decider.request('observe', marker=marker, question=QUESTION) for marker in markers]
        self.assertEqual([result['count'] for result in observed], [1, 1])
        self.assertEqual(states, {'connected'})
        self.assertTrue(mailbox.request('connections')[watcher - 1]['watchingInbox'])
