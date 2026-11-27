"""Verifies BT 041 in 2_backend-tests/bt-041-ai-readable-body.md."""

from pathlib import Path
import tempfile

from backend_support import CONNECTIONS, Fixture, HttpContractTest, connection_draft, rule_draft, start_backend, wait_for
from test_decision_timeout import DeciderFixture
from test_worker_recovery import save_rule


class ReadableBodyTest(HttpContractTest):
    def test_decision_receives_readable_body_as_evidence(self):
        directory = tempfile.TemporaryDirectory(prefix='aimap-ai-readable-body-')
        self.addCleanup(directory.cleanup)
        mailbox = Fixture()
        self.addCleanup(mailbox.close)
        decider = DeciderFixture()
        self.addCleanup(decider.close)
        _, self.address, _ = start_backend(self, Path(directory.name), AIMAP_DECIDER_URL=decider.url)

        saved, _ = self.request('POST', CONNECTIONS, connection_draft(mailbox), expected=201)
        self.assertEqual(saved['status'], 'connected')
        marker = 'Document reference NR-701'
        passage = 'Payment was received by bank transfer on Tuesday.'
        question = 'Is this a receipt?'
        condition = dict(kind='trueOrFalse', question=question, minimumConfidencePercent=80)
        save_rule(self.address, saved['id'], rule_draft('Read receipts', condition=condition))
        decider.request('answer', marker=marker, question=question, decision=True, expectedPassage=passage)
        message = 'readable-body@example.test'
        mailbox.request('deliver', messages=[dict(id=message, subject=marker, body=passage)])

        def observation():
            self.assertEqual(decider.request('errors'), [], 'Unexpected request at the decision provider')
            result = decider.request('observe', marker=marker, question=question)
            return result if result['lastStatus'] is not None else None

        received = wait_for('the decision provider result', observation)
        self.assertEqual(received['passageMismatches'], 0, received)
        self.assertEqual(received['lastStatus'], 200, received)

        def read_inbox():
            copies = mailbox.request('inspect', ids=[message])[message]
            return [(copy['folder'], copy['read']) for copy in copies] == [('INBOX', True)]

        wait_for('the receipt to be read in its inbox', read_inbox)
        self.assertEqual(decider.request('observe', marker=marker, question=question)['count'], 1)
