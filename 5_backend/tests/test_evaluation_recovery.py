"""Verifies BT 006 in 2_backend-tests/bt-006-imap-evaluation-recovery.md."""

import json
from pathlib import Path
import select
import socket
import socketserver
import sqlite3
import tempfile
import threading
import unittest
from urllib.request import urlopen

from backend_support import Fixture, PASSWORD, USERNAME, post_json, start_backend, wait_for


class ImapRelay(socketserver.ThreadingTCPServer):
    daemon_threads = True

    def __init__(self, port):
        super().__init__(('127.0.0.1', 0), ImapRelayHandler)
        self.target = ('127.0.0.1', port)
        self.dropped_fetch = threading.Event()
        self.thread = threading.Thread(target=self.serve_forever)
        self.thread.start()

    def close(self):
        self.shutdown()
        self.server_close()
        self.thread.join()


class ImapRelayHandler(socketserver.BaseRequestHandler):
    def handle(self):
        client = self.request
        with socket.create_connection(self.server.target) as peer:
            pending = b''
            while True:
                ready, _, _ = select.select([client, peer], [], [])
                for source in ready:
                    data = source.recv(8192)
                    if not data:
                        return
                    if source is peer:
                        client.sendall(data)
                        continue
                    pending += data
                    while b'\n' in pending:
                        line, pending = pending.split(b'\n', 1)
                        if b'BODY.PEEK[HEADER.FIELDS' in line and not self.server.dropped_fetch.is_set():
                            self.server.dropped_fetch.set()
                            return
                        peer.sendall(line + b'\n')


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
        relay = ImapRelay(mailbox.port)
        self.addCleanup(relay.close)
        path, address, _ = start_backend(self, Path(scratch.name))
        draft = dict(
            displayName='Evaluation recovery', serverAddress='127.0.0.1', port=relay.server_address[1],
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
