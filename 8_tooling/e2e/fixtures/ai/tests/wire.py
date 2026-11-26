"""Run after building the AI fixture with python3 fixtures/ai/tests/wire.py."""

import json
import os
from pathlib import Path
import subprocess
import unittest
import urllib.request


BINARY = Path(__file__).resolve().parents[2] / 'target' / 'debug' / (
    'aimap-ai-fixture.exe' if os.name == 'nt' else 'aimap-ai-fixture'
)


class DeciderWireTest(unittest.TestCase):
    def reply(self, question, decision):
        with subprocess.Popen(
            [BINARY], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
            env={**os.environ, 'AIMAP_DECIDER_BIND_HOST': '127.0.0.1', 'AIMAP_DECIDER_PORT': '0'},
        ) as fixture:
            try:
                port = json.loads(fixture.stdout.readline())['ready']['port']
                script = dict(id=1, command='answer', marker='test-message@example.test',
                              question=question['instructions'], decision=decision)
                fixture.stdin.write(json.dumps(script) + '\n')
                fixture.stdin.flush()
                self.assertEqual(json.loads(fixture.stdout.readline()), {'id': 1, 'result': None})
                payload = {
                    'state': 'Mailbox test reference test-message@example.test',
                    'questions': {'receipt-query': question},
                }
                request = urllib.request.Request(
                    f'http://127.0.0.1:{port}/v1/systemone', data=json.dumps(payload).encode(),
                    headers={'Content-Type': 'application/json'},
                )
                with urllib.request.urlopen(request, timeout=5) as reply:
                    self.assertEqual(reply.status, 200)
                    return json.load(reply)['answers']['receipt-query']
            finally:
                fixture.stdin.close()
                try:
                    self.assertEqual(fixture.wait(timeout=5), 0)
                finally:
                    if fixture.poll() is None:
                        fixture.kill()

    def test_choice_rounds_individual_probabilities_without_renormalizing(self):
        distribution = {'Receipt': 0.90625, 'Other': 0.03125, 'Statement': 0.03125, 'Notice': 0.03125}
        answer = self.reply({
            'type': 'choice', 'instructions': 'Which category fits?', 'criteria': dict.fromkeys(distribution),
        }, distribution)
        self.assertEqual(answer, {
            'type': 'choice', 'choice': 'Receipt', 'confidence': 0.875,
            'probabilities': {'Receipt': 0.9062, 'Other': 0.0312, 'Statement': 0.0312, 'Notice': 0.0312},
        })

    def test_malformed_replies_preserve_values(self):
        for question, reply in [
            ({'type': 'noul', 'instructions': 'Is this approved?'}, {'type': 'noul', 'noul': 1.01}),
            ({'type': 'choice', 'instructions': 'Which category fits?', 'criteria': {'Business': None, 'Spam': None}},
             {'type': 'choice', 'choice': 'Business', 'confidence': 0.5, 'probabilities': {'Business': 0.75, 'Spam': 0.05}}),
        ]:
            with self.subTest(reply=reply):
                self.assertEqual(self.reply(question, {'malformed': reply}), reply)


if __name__ == '__main__':
    unittest.main()
