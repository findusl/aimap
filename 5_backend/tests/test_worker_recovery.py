"""Verifies BT 020 and BT 023 in 2_backend-tests/."""

from concurrent.futures import ThreadPoolExecutor, wait
from http.client import HTTPConnection
import json
from pathlib import Path
import tempfile
from threading import Event
import unittest
from urllib.parse import urlsplit

from backend_support import (
    Fixture, PASSWORD, USERNAME, get_json, post_json, send_json, start_backend,
    start_backend_process, stop_backend, wait_for,
)
from relay import ImapRelay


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


def save_rule(address, connection_id, rule=READ_INVOICES):
    url = f'{address}/api/connections/{connection_id}/rules'
    with post_json(url, dict(rule=rule)) as response:
        if response.status == 201:
            return
        if response.status != 202:
            raise AssertionError(f'Unexpected rule save response: {response.status}')
        queued = response.headers['Location']
    wait_for('the queued rule save', lambda: get_json(f'{address}{queued}')['status'] == 'saved')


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
