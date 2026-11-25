"""Verifies BT 003 in 2_backend-tests/bt-003-ai-decision-timeout.md."""

import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest
from urllib.request import Request, urlopen

from backend_support import Fixture, PASSWORD, ROOT, USERNAME, start_backend, wait_for


class DeciderFixture(Fixture):
    def __init__(self):
        binary = ROOT / '8_tooling/e2e/fixtures/target/debug' / (
            'aimap-ai-fixture.exe' if os.name == 'nt' else 'aimap-ai-fixture'
        )
        self.process = subprocess.Popen(
            [binary], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
            env={**os.environ, 'AIMAP_DECIDER_BIND_HOST': '127.0.0.1', 'AIMAP_DECIDER_PORT': '0'},
        )
        try:
            ready = self.process.stdout.readline()
            if not ready:
                raise RuntimeError('Decision fixture exited before reporting readiness')
            port = json.loads(ready)['ready']['port']
        except BaseException:
            self.close()
            raise
        self.url = f'http://127.0.0.1:{port}/v1/systemone'
        self.next_id = 1


def post_json(url, data):
    return urlopen(
        Request(url, data=json.dumps(data).encode(), headers={'Content-Type': 'application/json'}),
        timeout=12,
    )


class DecisionTimeoutTest(unittest.TestCase):
    def test_held_decision_expires_without_applying_collected_actions(self):
        scratch = tempfile.TemporaryDirectory(prefix='aimap-decision-test-')
        self.addCleanup(scratch.cleanup)
        mailbox = Fixture()
        self.addCleanup(mailbox.close)
        decider = DeciderFixture()
        self.addCleanup(decider.close)
        path, address, output = start_backend(
            self, Path(scratch.name), AIMAP_DECIDER_URL=decider.url, AIMAP_DECIDER_TIMEOUT_MS='750',
        )
        connection = dict(
            displayName='Decision timeout', serverAddress='127.0.0.1', port=mailbox.port,
            security='unencrypted', useLogin=True, username=USERNAME, password=PASSWORD,
        )
        with post_json(f'{address}/api/connections', connection) as response:
            self.assertEqual(response.status, 201)
            saved = json.load(response)
            self.assertEqual(saved['status'], 'connected')

        question = 'Is this invoice approved?'
        self.save_rule(
            address, saved['id'], 'File invoices', 1, True,
            dict(kind='text', field='subject', comparison='contains', value='invoice'),
            dict(moveToFolder='Archive'),
        )
        self.save_rule(
            address, saved['id'], 'Mark approved invoices read', 2, False,
            dict(kind='trueOrFalse', question=question, minimumConfidencePercent=80),
            dict(markAsRead=True),
        )

        database = sqlite3.connect(path)
        self.addCleanup(database.close)

        def history():
            return database.execute(
                'SELECT uid, outcome FROM processing_history WHERE connection_id = ? ORDER BY uid',
                (saved['id'],),
            ).fetchall()

        def deliver(marker):
            mailbox.request(
                'deliver', messages=[dict(id=f'{marker}@example.test', subject='invoice', body=marker)],
            )

        def locations(marker):
            message_id = f'{marker}@example.test'
            return [(copy['folder'], copy['read']) for copy in mailbox.request('inspect', ids=[message_id])[message_id]]

        original = 'timed-out-email'
        hold = decider.request('hold', marker=original, question=question)
        deliver(original)
        wait_for('the failed decision outcome', lambda: history() == [(1, 'failed')])
        wait_for('the dropped decision request', lambda: not decider.request('pending', hold=hold))
        self.assertEqual(decider.request('observe', marker=original, question=question)['count'], 1)
        self.assertIn('The AI decision service did not respond in time.', output.read_text())
        self.assertEqual(locations(original), [('INBOX', False)])

        new = 'next-email'
        for marker in (original, new):
            decider.request('answer', marker=marker, question=question, decision=True)
        deliver(new)
        wait_for('the next processed message', lambda: history() == [(1, 'failed'), (2, 'processed')])
        self.assertEqual(locations(new), [('Archive', True)])
        self.assertEqual(locations(original), [('INBOX', False)])
        self.assertEqual(decider.request('observe', marker=original, question=question)['count'], 1)

    def save_rule(self, address, connection_id, title, position, continue_after_match, condition, actions):
        rule = dict(
            title=title, position=position, continueAfterMatch=continue_after_match,
            match='all', conditions=[condition], actions=actions,
        )
        with post_json(f'{address}/api/connections/{connection_id}/rules', dict(rule=rule)) as response:
            if response.status == 201:
                return
            self.assertEqual(response.status, 202)
            location = response.headers['Location']

        def saved_status():
            with urlopen(f'{address}{location}', timeout=12) as response:
                result = json.load(response)
            self.assertNotEqual(result['status'], 'failed')
            return result['status'] == 'saved'

        wait_for('the saved filtering rule', saved_status)
