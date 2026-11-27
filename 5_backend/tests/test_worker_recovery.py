"""Verifies BT 020 in 2_backend-tests/."""

import json
from pathlib import Path
import tempfile
import unittest

from backend_support import (
    Fixture, PASSWORD, USERNAME, get_json, post_json, send_json,
    start_backend_process, stop_backend, wait_for,
)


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
