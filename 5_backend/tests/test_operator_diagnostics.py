"""Verifies BT 030 in 2_backend-tests/bt-030-sorting-operator-diagnostics.md."""

import json
from pathlib import Path
import re
import tempfile
import unittest

from backend_support import Fixture, PASSWORD, USERNAME, post_json, start_backend, wait_for
from reply_peer import DecisionReplyPeer
from test_decision_timeout import DeciderFixture
from test_worker_recovery import READ_INVOICES, locations, save_rule, wait_for_read


PRIVATE_SUBJECT = 'Private invoice subject'
QUESTION = 'Is this confidential invoice approved?'
FAILED = 'first-private-body'
SUCCEEDED = 'second-private-body'
RAW_REPLY = b'{"detail":"private-provider-error-text"}'
RAW_INVALID_REPLY = b'{"answers":["private-provider-invalid-text"]}'


def sorting_failures(output, connection_id, uid):
    identity = re.compile(rf'\b{re.escape(connection_id)}\b')
    message = re.compile(rf'\b(?:message|uid)[ =:#]+{uid}\b', re.I)
    failure = re.compile(r'\b(?:could not|cannot|unable|failed|failure|error)\b', re.I)
    return [line for line in output.splitlines() if (
        identity.search(line) and message.search(line) and failure.search(line)
        and re.search(r'\bsort\w*\b', line, re.I)
    )]


class SortingDiagnosticsTest(unittest.TestCase):
    def test_rejected_imap_action_has_a_reason(self):
        output, connection = self.verify_mail_effects()
        self.assert_sorting_failure(output, connection, r'\bmark\b.*\bread\b')

    def test_provider_http_failure_includes_the_actual_status(self):
        for status in (422, 503):
            with self.subTest(status=status):
                self.verify_http_peer(rf'\bHTTP\s+{status}\b', (status, RAW_REPLY))

    def test_failed_request_is_distinct_from_an_expired_deadline(self):
        self.verify_http_peer(r'\b(?:send|receive|transport)\b.*\brequest\b', None)

    def test_invalid_provider_reply_has_a_sanitized_reason(self):
        self.verify_http_peer(r'\b(?:invalid|unusable)\b.*\b(?:answer|reply|response)\b', (200, RAW_INVALID_REPLY))

    def verify_http_peer(self, reason, first_reply):
        peer = DecisionReplyPeer(first_reply)
        try:
            output, connection = self.verify_mail_effects(peer=peer)
            self.assertEqual(len(peer.states), 2)
            self.assertIn(FAILED, peer.states[0])
            self.assertIn(SUCCEEDED, peer.states[1])
            self.assert_sorting_failure(output, connection, reason)
        finally:
            peer.close()

    def test_expired_deadline_has_a_distinct_reason(self):
        decider = DeciderFixture()
        self.addCleanup(decider.close)
        hold = decider.request('hold', marker=FAILED, question=QUESTION)
        decider.request('answer', marker=SUCCEEDED, question=QUESTION, decision=True)
        output, connection = self.verify_mail_effects(peer=decider, timeout='750')
        self.assertFalse(decider.request('pending', hold=hold))
        for marker in (FAILED, SUCCEEDED):
            self.assertEqual(decider.request('observe', marker=marker, question=QUESTION)['count'], 1)
        self.assert_sorting_failure(output, connection, r'\b(?:time[ -]?out|deadline|in time)\b')

    def verify_mail_effects(self, peer=None, timeout='2000'):
        scratch = tempfile.TemporaryDirectory(prefix='aimap-diagnostics-')
        self.addCleanup(scratch.cleanup)
        directory = Path(scratch.name)
        mailbox = Fixture()
        self.addCleanup(mailbox.close)
        settings = {} if peer is None else {'AIMAP_DECIDER_URL': peer.url, 'AIMAP_DECIDER_TIMEOUT_MS': timeout}
        diagnostics = directory / 'stderr.log'
        with diagnostics.open('w') as stderr:
            _, address, _ = start_backend(self, directory, stderr=stderr, **settings)
        with post_json(f'{address}/api/connections', dict(
            displayName='Diagnostic mailbox', serverAddress='127.0.0.1', port=mailbox.port,
            security='unencrypted', useLogin=True, username=USERNAME, password=PASSWORD,
        )) as response:
            self.assertEqual(response.status, 201)
            saved = json.load(response)
            self.assertEqual(saved['status'], 'connected')
        conditions = READ_INVOICES['conditions'] if peer is None else [
            dict(kind='trueOrFalse', question=QUESTION, minimumConfidencePercent=80),
        ]
        save_rule(address, saved['id'], {**READ_INVOICES, 'conditions': conditions})
        failed, succeeded = (f'{marker}@example.test' for marker in (FAILED, SUCCEEDED))
        if peer is None:
            mailbox.request('reject', message=failed, action='read', reject=True)
        mailbox.request('deliver', messages=[dict(id=failed, subject=PRIVATE_SUBJECT, body=FAILED)])
        wait_for("the first invoice's sorting failure", lambda: sorting_failures(
            diagnostics.read_text(), saved['id'], 1,
        ))
        self.assertEqual(locations(mailbox, failed), [('INBOX', False)])
        if peer is None:
            self.assertEqual(mailbox.request('rejections', message=failed, action='read'), [['INBOX']])
        mailbox.request('deliver', messages=[dict(id=succeeded, subject=PRIVATE_SUBJECT, body=SUCCEEDED)])
        wait_for_read(mailbox, succeeded)
        self.assertEqual(locations(mailbox, failed), [('INBOX', False)])
        return diagnostics.read_text(), saved['id']

    def assert_sorting_failure(self, output, connection, reason):
        pattern = re.compile(reason, re.I)
        self.assertTrue(any(pattern.search(line) for line in sorting_failures(output, connection, 1)), output)
        self.assertEqual(sorting_failures(output, connection, 2), [])
        for private in (USERNAME, PASSWORD, PRIVATE_SUBJECT, FAILED, SUCCEEDED, QUESTION,
                        'private-provider-error-text', 'private-provider-invalid-text'):
            self.assertNotIn(private, output)
