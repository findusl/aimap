"""Verifies BT 010 and BT 011 in 2_backend-tests/."""

from copy import deepcopy
from pathlib import Path
import tempfile

from backend_support import CONNECTIONS, Fixture, HttpContractTest, connection_draft, rule_draft, start_backend


TEST_DRAFT = '/api/connection-tests'

class DraftContractTest(HttpContractTest):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix='aimap-http-drafts-')
        self.addCleanup(directory.cleanup)
        self.mailbox = Fixture()
        self.addCleanup(self.mailbox.close)
        _, self.address, _ = start_backend(self, Path(directory.name))

    def reject(self, method, route, data, pointer):
        body, _ = self.request(method, route, data, expected=422)
        self.assertIn(pointer, [issue['path'] for issue in body['issues']], body)

    def test_connection_draft_validation(self):
        draft = connection_draft(self.mailbox)
        passed, _ = self.request('POST', TEST_DRAFT, draft, expected=200)
        self.assertEqual(passed['outcome'], 'passed')

        # The reserved suffix lets the API validate host syntax independently of any mailbox.
        for host, port in (
            ('mail.invalid', 1), ('mail.invalid', 65535),
            ('a' * 63 + '.invalid', 143), ('mail-gateway.invalid', 143),
        ):
            with self.subTest(host=host, port=port):
                valid = dict(
                    displayName='Draft hostname', serverAddress=host, port=port,
                    security='unencrypted', useLogin=False,
                )
                result, _ = self.request('POST', TEST_DRAFT, valid, expected=200)
                self.assertIn(result['outcome'], ('passed', 'failed'))

        for route in (TEST_DRAFT, CONNECTIONS):
            fractional = draft['port'] + 0.5 if draft['port'] < 65535 else 65534.5
            for field, value in (('port', 0), ('port', 65536), ('port', fractional), ('username', ''), ('password', '')):
                with self.subTest(route=route, field=field, value=value):
                    self.reject('POST', route, {**draft, field: value}, f'/{field}')

        for host in ('a' * 64 + '.invalid', '-mail.invalid', 'mail-.invalid'):
            with self.subTest(invalid_host=host):
                self.reject('POST', TEST_DRAFT, {**draft, 'serverAddress': host}, '/serverAddress')

        listed, _ = self.request('GET', CONNECTIONS, expected=200)
        self.assertEqual(listed, [])

    def test_rule_request_and_order_contract(self):
        saved, _ = self.request('POST', CONNECTIONS, connection_draft(self.mailbox), expected=201)
        self.request('PUT', f'{CONNECTIONS}/{saved["id"]}/activity', {'active': False}, expected=200)
        connection = f'{CONNECTIONS}/{saved["id"]}'
        rules = f'{connection}/rules'
        self.assertEqual(self.request('GET', rules, expected=200)[0], [])

        choice = dict(
            kind='multipleChoice', question='Which type of message is this?', minimumConfidencePercent=80,
            options=['Invoice', 'Order'], checkedOption='Invoice',
        )
        first, _ = self.request('POST', rules, {'rule': rule_draft('Archive invoices', actions={'moveToFolder': 'Archive'})}, expected=201)
        second, _ = self.request('POST', rules, {'rule': rule_draft('Read invoices', 2, condition=choice)}, expected=201)
        third, _ = self.request('POST', rules, {'rule': rule_draft('Read other mail', 3)}, expected=201)
        initial, _ = self.request('GET', rules, expected=200)
        self.assertEqual(initial, [first, second, third])
        self.assertEqual(first['rule']['actions'], {'moveToFolder': 'Archive'})
        self.assertEqual(second['rule']['actions'], {'markAsRead': True})
        self.assertIs(second['rule']['actions']['markAsRead'], True)
        self.assertIs(initial[1]['rule']['actions']['markAsRead'], True)
        self.assertEqual([item['rule']['position'] for item in initial], [1, 2, 3])

        for route, position in ((rules, 4), (f'{rules}/{second["id"]}', 2)):
            for options in (['Invoice'], ['Invoice', 'Invoice'], ['Invoice', '   ']):
                with self.subTest(route=route, options=options):
                    draft = rule_draft('Change invoices', position, condition={**choice, 'options': options})
                    self.reject('POST', route, {'rule': draft}, '/rule/conditions/0/options')
            with self.subTest(route=route, position=position - 0.5):
                draft = rule_draft('Change invoices', position - 0.5)
                self.reject('POST', route, {'rule': draft}, '/rule/position')

        valid = rule_draft('Extra fields', 4)
        unknown_paths = (
            ('/experimental', {'rule': valid, 'experimental': True}),
            ('/rule/experimental', {'rule': {**valid, 'experimental': True}}),
            ('/rule/conditions/0/extra~1field~0tag', {'rule': {
                **valid, 'conditions': [{**valid['conditions'][0], 'extra/field~tag': True}],
            }}),
            ('/rule/actions/experimental', {'rule': {**valid, 'actions': {'markAsRead': True, 'experimental': True}}}),
        )
        for pointer, payload in unknown_paths:
            with self.subTest(pointer=pointer):
                self.reject('POST', rules, payload, pointer)

        move = f'{rules}/{third["id"]}/position'
        for position in (1.5, 0, 4):
            with self.subTest(move_position=position):
                self.reject('PUT', move, {'position': position}, '/position')
        self.assertEqual(self.request('GET', rules, expected=200)[0], initial)

        self.request('PUT', move, {'position': 1}, expected=204)
        reordered, _ = self.request('GET', rules, expected=200)
        expected = deepcopy([third, first, second])
        for index, item in enumerate(expected, 1):
            item['rule']['position'] = index
        self.assertEqual(reordered, expected)

        self.request('DELETE', connection, expected=204)
        self.request('GET', rules, expected=404)
