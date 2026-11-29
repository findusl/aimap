"""Run after building the fixture with python3 fixtures/imap/tests/wire.py."""

import imaplib
import json
import os
from pathlib import Path
import socket
import ssl
import subprocess
from tempfile import TemporaryDirectory
import unittest

BINARY = Path(__file__).resolve().parents[2] / 'target' / 'debug' / (
    'aimap-imap-fixture.exe' if os.name == 'nt' else 'aimap-imap-fixture'
)
USERNAME = 'wire@example.test'
PASSWORD = 'fixture-password'


class Fixture:
    def __init__(self, *, tls=None, **options):
        config = dict(
            bindHost='127.0.0.1', port=0, online=True,
            security='Unencrypted', username=USERNAME, password=PASSWORD,
            push=True, folders=['Archive'],
        )
        config.update(options)
        fixture_env = {**os.environ, 'AIMAP_IMAP_CONFIG': json.dumps(config)}
        if tls:
            certificate, key = tls
            fixture_env.update(AIMAP_IMAP_TLS_CERT=str(certificate), AIMAP_IMAP_TLS_KEY=str(key))
        self.process = subprocess.Popen(
            [BINARY], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
            env=fixture_env,
        )
        try:
            ready = self.process.stdout.readline()
            if not ready:
                raise RuntimeError('Fixture exited before reporting readiness')
            self.port = json.loads(ready)['ready']['port']
        except BaseException:
            self.close()
            raise
        self.next_id = 1

    def request(self, command, **options):
        request = dict(id=self.next_id, command=command, **options)
        self.next_id += 1
        self.process.stdin.write(json.dumps(request) + '\n')
        self.process.stdin.flush()
        reply = json.loads(self.process.stdout.readline())
        if reply['id'] != request['id']:
            raise AssertionError(f'Unexpected fixture reply {reply}')
        if 'error' in reply:
            raise RuntimeError(reply['error'])
        return reply['result']

    def close(self):
        try:
            self.process.stdin.close()
            if self.process.wait(timeout=5) != 0:
                raise RuntimeError('Fixture exited unsuccessfully')
        finally:
            if self.process.poll() is None:
                self.process.kill()
                self.process.wait()
            self.process.stdout.close()


class ImapWireTest(unittest.TestCase):
    def test_lists_and_moves_to_a_modified_utf7_folder(self):
        folder = 'Work/R&D/台北'
        wire = '"Work/R&-D/&U,BTFw-"'
        fixture = Fixture(folders=[folder])
        self.addCleanup(fixture.close)
        invoice = 'international-folder@example.test'
        fixture.request('deliver', messages=[{'id': invoice, 'subject': 'Invoice'}])
        with imaplib.IMAP4('127.0.0.1', fixture.port, timeout=5) as client:
            self.assertIn('IMAP4REV1', client.capabilities)
            client.login(USERNAME, PASSWORD)
            self.assertIn(f'() "/" {wire}'.encode(), client.list()[1])
            self.assertEqual(client.select('INBOX'), ('OK', [b'1']))
            self.assertEqual(client.uid('MOVE', '1', wire)[0], 'OK')
            self.assertEqual(client.select('INBOX'), ('OK', [b'0']))
            self.assertEqual(client.select(wire), ('OK', [b'1']))
            self.assertEqual(client.status(wire, '(MESSAGES)'), ('OK', [f'{wire} (MESSAGES 1)'.encode()]))
        locations = fixture.request('inspect', ids=[invoice])
        self.assertEqual([copy['folder'] for copy in locations[invoice]], [folder])

    def starttls_fixture(self, **options):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        certificate = Path(directory.name) / 'certificate.pem'
        key = Path(directory.name) / 'key.pem'
        subprocess.run([
            'openssl', 'req', '-newkey', 'rsa:2048', '-x509', '-nodes', '-days', '2',
            '-subj', '/CN=IMAP wire test', '-addext', 'subjectAltName=IP:127.0.0.1',
            '-keyout', str(key), '-out', str(certificate),
        ], check=True, capture_output=True)
        fixture = Fixture(tls=(certificate, key), security='STARTTLS', **options)
        self.addCleanup(fixture.close)
        return fixture, certificate

    def test_rev2_selects_and_moves_to_utf8_folder_without_enable(self):
        folder = 'Work/R&-D/台北'
        name_bytes = folder.encode()
        wire = f'"{folder}"'.encode()
        list_suffix = f' "/" {{{len(name_bytes)}}}\r\n'.encode() + name_bytes + b'\r\n'
        fixture, certificate = self.starttls_fixture(
            revision='IMAP4rev2', folders=[folder, 'Projects', 'Projects/Active'],
        )
        invoice = 'rev2-folder@example.test'
        fixture.request('deliver', messages=[{'id': invoice, 'subject': 'Invoice'}])

        def command(peer, stream, tag, request, status=b'OK'):
            peer.sendall(tag + b' ' + request + b'\r\n')
            responses = []
            while True:
                line = stream.readline()
                self.assertTrue(line, f'IMAP peer closed during {tag!r}')
                if line.startswith(tag + b' '):
                    self.assertTrue(line.startswith(tag + b' ' + status + b' '), line)
                    return responses
                responses.append(line)

        context = ssl.create_default_context(cafile=str(certificate))
        with socket.create_connection(('127.0.0.1', fixture.port), timeout=5) as plain:
            with plain.makefile('rb') as stream:
                self.assertTrue(stream.readline().startswith(b'* OK '))
                command(plain, stream, b'a1', b'STARTTLS')
            with context.wrap_socket(plain, server_hostname='127.0.0.1') as peer, peer.makefile('rb') as stream:
                capabilities, = command(peer, stream, b'a2', b'CAPABILITY')
                self.assertIn(b'IMAP4rev2', capabilities.split())
                self.assertNotIn(b'IMAP4rev1', capabilities.split())
                self.assertNotIn(b'MOVE', capabilities.split())
                command(peer, stream, b'a3', f'LOGIN {USERNAME} {PASSWORD}'.encode())
                listing = command(peer, stream, b'a4', b'LIST "" *')
                self.assertIn(b'* LIST (\\HasNoChildren)' + list_suffix, b''.join(listing))
                self.assertIn(b'* LIST (\\Noselect) "/" "Work/R&-D"\r\n', listing)
                projects, = [line for line in listing if line.endswith(b' "/" "Projects"\r\n')]
                self.assertNotIn(b'\\HasNoChildren', projects)
                command(peer, stream, b'a5', b'SELECT "Work/R&-D"', status=b'NO')
                inbox = command(peer, stream, b'a6', b'SELECT INBOX')
                self.assertIn(b'* 1 EXISTS\r\n', inbox)
                self.assertFalse(any(b' RECENT\r\n' in line for line in inbox))
                command(peer, stream, b'a7', b'UID MOVE 1 ' + wire)
                self.assertIn(b'* 0 EXISTS\r\n', command(peer, stream, b'a8', b'SELECT INBOX'))
                destination = command(peer, stream, b'a9', b'SELECT ' + wire)
                self.assertIn(b'* LIST ()' + list_suffix, b''.join(destination))
                self.assertIn(b'* 1 EXISTS\r\n', destination)
                self.assertTrue(any(line.startswith(b'* OK [CLOSED]') for line in destination))
        locations = fixture.request('inspect', ids=[invoice])
        self.assertEqual([copy['folder'] for copy in locations[invoice]], [folder])

    def test_refusal_sends_bye_and_closes_before_starttls(self):
        fixture, _ = self.starttls_fixture(refuseGreeting=True)
        with socket.create_connection(('127.0.0.1', fixture.port), timeout=5) as peer:
            with peer.makefile('rb') as stream:
                self.assertTrue(stream.readline().startswith(b'* BYE '))
                self.assertEqual(stream.readline(), b'')

    def test_starttls_sasl_plain_only_refuses_login_with_valid_credentials(self):
        fixture, certificate = self.starttls_fixture(saslPlainOnly=True)
        with imaplib.IMAP4('127.0.0.1', fixture.port, timeout=5) as client:
            self.assertIn('LOGINDISABLED', client.capabilities)
            self.assertNotIn('AUTH=PLAIN', client.capabilities)
            client.starttls(ssl.create_default_context(cafile=str(certificate)))
            self.assertIn('LOGINDISABLED', client.capabilities)
            self.assertIn('AUTH=PLAIN', client.capabilities)
            with self.assertRaises(imaplib.IMAP4.error):
                client.login(USERNAME, PASSWORD)
            self.assertEqual(client.authenticate('PLAIN', lambda _: f'\0{USERNAME}\0{PASSWORD}'.encode())[0], 'OK')
            self.assertEqual(client.select('INBOX'), ('OK', [b'0']))

    def test_uidvalidity_distinguishes_mailboxes_and_survives_an_outage(self):
        for validity in (41, 42):
            fixture = Fixture(uidValidity=validity)
            self.addCleanup(fixture.close)
            with imaplib.IMAP4('127.0.0.1', fixture.port, timeout=5) as client:
                client.login(USERNAME, PASSWORD)
                self.assertEqual(client.select('INBOX'), ('OK', [b'0']))
                self.assertEqual(client.response('UIDVALIDITY')[1], [str(validity).encode()])
                self.assertEqual(client.status('Archive', '(UIDVALIDITY)'),
                                 ('OK', [f'"Archive" (UIDVALIDITY {validity})'.encode()]))
                self.assertEqual(client.append('INBOX', None, None, b'Subject: Invoice\r\n\r\nBody')[0], 'OK')
                self.assertEqual(client.response('APPENDUID')[1], [f'{validity} 1'.encode()])
                self.assertEqual(client.uid('COPY', '1', 'Archive')[0], 'OK')
                self.assertEqual(client.response('COPYUID')[1], [f'{validity} 1 1'.encode()])

            fixture.request('setOnline', online=False)
            fixture.request('setOnline', online=True)
            with imaplib.IMAP4('127.0.0.1', fixture.port, timeout=5) as client:
                client.login(USERNAME, PASSWORD)
                self.assertEqual(client.select('INBOX'), ('OK', [b'1']))
                self.assertEqual(client.response('UIDVALIDITY')[1], [str(validity).encode()])

    def test_folder_uidvalidity_follows_selection_and_destination(self):
        fixture = Fixture(uidValidity=41, folderUidValidity={'Archive': 81})
        self.addCleanup(fixture.close)
        raw = b'Subject: Invoice\r\n\r\nBody'
        with imaplib.IMAP4('127.0.0.1', fixture.port, timeout=5) as client:
            client.login(USERNAME, PASSWORD)
            self.assertEqual(client.select('INBOX'), ('OK', [b'0']))
            self.assertEqual(client.response('UIDVALIDITY')[1], [b'41'])
            self.assertEqual(client.status('Archive', '(UIDVALIDITY)'), ('OK', [b'"Archive" (UIDVALIDITY 81)']))
            self.assertEqual(client.append('INBOX', None, None, raw)[0], 'OK')
            self.assertEqual(client.response('APPENDUID')[1], [b'41 1'])
            self.assertEqual(client.uid('COPY', '1', 'Archive')[0], 'OK')
            self.assertEqual(client.response('COPYUID')[1], [b'81 1 1'])
            self.assertEqual(client.uid('MOVE', '1', 'Archive')[0], 'OK')
            self.assertEqual(client.response('COPYUID')[1], [b'81 1 2'])
            self.assertEqual(client.select('Archive', readonly=True), ('OK', [b'2']))
            self.assertEqual(client.response('UIDVALIDITY')[1], [b'81'])
            self.assertEqual(client.append('Archive', None, None, raw)[0], 'OK')
            self.assertEqual(client.response('APPENDUID')[1], [b'81 3'])

    def test_concurrent_read_precedes_a_scoped_store_refusal(self):
        fixture = Fixture()
        self.addCleanup(fixture.close)
        target = 'read-race@example.test'
        bystander = 'bystander@example.test'
        fixture.request('deliver', messages=[
            {'id': target, 'subject': 'Race'}, {'id': bystander, 'subject': 'Bystander'},
        ])
        fixture.request('readBeforeRefusal', message=target)
        with imaplib.IMAP4('127.0.0.1', fixture.port, timeout=5) as client:
            client.login(USERNAME, PASSWORD)
            self.assertEqual(client.select('INBOX'), ('OK', [b'2']))
            self.assertIn(b'FLAGS ()', client.uid('FETCH', '1', '(FLAGS)')[1][0])
            self.assertEqual(client.uid('STORE', '1', '+FLAGS', '(\\Seen)')[0], 'NO')
            self.assertIn(b'FLAGS (\\Seen)', client.uid('FETCH', '1', '(FLAGS)')[1][0])
            self.assertIn(b'FLAGS ()', client.uid('FETCH', '2', '(FLAGS)')[1][0])
            self.assertEqual(client.uid('STORE', '2', '+FLAGS', '(\\Seen)')[0], 'OK')
            self.assertEqual(client.uid('STORE', '1', '-FLAGS', '(\\Seen)')[0], 'OK')
            self.assertEqual(client.uid('STORE', '1', '+FLAGS', '(\\Seen)')[0], 'OK')
        self.assertEqual(fixture.request('rejections', message=target, action='read'), [['INBOX']])
        self.assertEqual(fixture.request('rejections', message=bystander, action='read'), [])

    def test_advertises_idle_before_refusing_the_authenticated_command(self):
        fixture = Fixture(refuseIdle=True)
        self.addCleanup(fixture.close)
        with socket.create_connection(('127.0.0.1', fixture.port), timeout=5) as client, client.makefile('rb') as stream:
            self.assertTrue(stream.readline().startswith(b'* OK'))
            client.sendall(f'a1 LOGIN {USERNAME} {PASSWORD}\r\na2 SELECT INBOX\r\na3 IDLE\r\n'.encode())
            lines = stream.readlines()
        self.assertTrue(any(line.startswith(b'a1 OK [CAPABILITY ') and b' IDLE ' in line for line in lines), lines)
        self.assertTrue(any(line.startswith(b'a2 OK ') for line in lines), lines)
        self.assertFalse(any(line.startswith(b'+') for line in lines), lines)
        self.assertEqual(lines[-1], b'a3 BAD IDLE is unavailable\r\n')
        self.assertEqual(fixture.request('counters')['watchers'], 0)

    def test_removes_only_the_identified_message_when_store_arrives(self):
        fixture = Fixture()
        self.addCleanup(fixture.close)
        target = 'gone-at-store@example.test'
        other = 'another-store@example.test'
        fixture.request('removeDuringStore', message=target)
        fixture.request('deliver', messages=[
            {'id': target, 'subject': 'Target', 'folder': 'Archive'},
            {'id': other, 'subject': 'Other', 'folder': 'Archive'},
        ])
        with imaplib.IMAP4('127.0.0.1', fixture.port, timeout=5) as client:
            client.login(USERNAME, PASSWORD)
            self.assertEqual(client.select('Archive'), ('OK', [b'2']))
            self.assertEqual(client.uid('FETCH', '1', '(FLAGS)')[0], 'OK')
            self.assertEqual(fixture.request('rejections', message=target, action='read'), [])
            status, text = client.uid('STORE', '1', '+FLAGS', r'(\Seen)')
            self.assertEqual(status, 'NO')
            self.assertIn(b'Message no longer exists', b' '.join(text))
            self.assertEqual(fixture.request('rejections', message=target, action='read'), [['Archive']])
            self.assertEqual(client.uid('STORE', '2', '+FLAGS', r'(\Seen)')[0], 'OK')
        locations = fixture.request('inspect', ids=[target, other])
        self.assertEqual(locations.get(target, []), [])
        self.assertTrue(locations[other][0]['read'])

    def test_refuses_a_single_uid_flags_fetch_without_blocking_the_scan(self):
        fixture = Fixture()
        self.addCleanup(fixture.close)
        target = 'refused-flags@example.test'
        fixture.request('deliver', messages=[{'id': target, 'subject': 'Target'}])
        fixture.request('reject', message=target, action='flags', reject=True)
        with imaplib.IMAP4('127.0.0.1', fixture.port, timeout=5) as client:
            client.login(USERNAME, PASSWORD)
            client.select('INBOX')
            self.assertEqual(client.uid('FETCH', '1:*', '(UID FLAGS)')[0], 'OK')
            self.assertEqual(client.uid('FETCH', '1', '(UID FLAGS BODY.PEEK[HEADER])')[0], 'OK')
            self.assertEqual(client.uid('FETCH', '1', '(UID FLAGS)')[0], 'NO')
        self.assertEqual(fixture.request('rejections', message=target, action='flags'), [['INBOX']])

    def test_a_move_race_acknowledges_the_missing_uid_without_mapping(self):
        fixture = Fixture()
        self.addCleanup(fixture.close)
        target = 'moved-before-move@example.test'
        fixture.request('addFolder', folder='Keep')
        fixture.request('moveDuringMove', message=target, folder='Keep')
        fixture.request('deliver', messages=[{'id': target, 'subject': 'Target'}])
        with imaplib.IMAP4('127.0.0.1', fixture.port, timeout=5) as client:
            client.login(USERNAME, PASSWORD)
            client.select('INBOX')
            self.assertEqual(client.uid('FETCH', '1', '(UID FLAGS)')[0], 'OK')
            self.assertEqual(fixture.request('inspect', ids=[target])[target][0]['folder'], 'INBOX')
            status, data = client.uid('MOVE', '1', 'Archive')
            self.assertEqual(status, 'OK')
            self.assertNotIn(b'COPYUID', b' '.join(data))
            self.assertEqual(client.response('COPYUID'), ('COPYUID', [None]))
        self.assertEqual(fixture.request('inspect', ids=[target])[target][0]['folder'], 'Keep')

    def test_reports_a_read_then_a_concurrent_unread_in_the_same_store_reply(self):
        fixture = Fixture()
        self.addCleanup(fixture.close)
        invoice = 'read-then-unread@example.test'
        fixture.request('unreadDuringStore', message=invoice)
        fixture.request('deliver', messages=[{'id': invoice, 'subject': 'Invoice'}])
        with imaplib.IMAP4('127.0.0.1', fixture.port, timeout=5) as client:
            client.login(USERNAME, PASSWORD)
            client.select('INBOX')
            result, flags = client.uid('STORE', '1', '+FLAGS', r'(\Seen)')
            self.assertEqual(result, 'OK')
            self.assertEqual(len(flags), 2)
            self.assertIn(rb'FLAGS (\Seen)', flags[0])
            self.assertIn(b'FLAGS ()', flags[1])
            self.assertIn(b'FLAGS ()', client.uid('FETCH', '1', '(FLAGS)')[1][0])
        self.assertTrue(fixture.request('clearedReadDuringStore', message=invoice))
        self.assertEqual(fixture.request('inspect', ids=[invoice])[invoice][0]['read'], False)

    def test_idle_reports_reversible_deletion_without_changing_uid_or_read_flag(self):
        fixture = Fixture()
        self.addCleanup(fixture.close)
        message = 'reversible-deletion@example.test'
        fixture.request('deliver', messages=[
            {'id': message, 'subject': 'Invoice', 'deleted': True, 'read': True},
        ])
        with imaplib.IMAP4('127.0.0.1', fixture.port, timeout=5) as client:
            client.login(USERNAME, PASSWORD)
            self.assertEqual(client.select('INBOX'), ('OK', [b'1']))
            flags, = client.uid('FETCH', '1', '(UID FLAGS)')[1]
            self.assertIn(rb'UID 1 FLAGS (\Deleted \Seen)', flags)

        with socket.create_connection(('127.0.0.1', fixture.port), timeout=5) as watcher:
            with watcher.makefile('rb') as stream:
                self.assertTrue(stream.readline().startswith(b'* OK'))
                watcher.sendall(f'a1 LOGIN {USERNAME} {PASSWORD}\r\na2 SELECT INBOX\r\na3 IDLE\r\n'.encode())
                while True:
                    line = stream.readline()
                    self.assertTrue(line, 'Client disconnected before IDLE')
                    if line.startswith(b'+'):
                        break
                fixture.request('setDeleted', message=message, deleted=False)
                self.assertEqual(stream.readline(), b'* 1 FETCH (UID 1 FLAGS (\\Seen))\r\n')
                fixture.request('setDeleted', message=message, deleted=True)
                self.assertEqual(stream.readline(), b'* 1 FETCH (UID 1 FLAGS (\\Deleted \\Seen))\r\n')
        copy, = fixture.request('inspect', ids=[message])[message]
        self.assertEqual((copy['folder'], copy['read'], copy['deleted']), ('INBOX', True, True))

    def test_idle_and_scoped_mutation_refusals(self):
        fixture = Fixture()
        self.addCleanup(fixture.close)
        watcher = socket.create_connection(('127.0.0.1', fixture.port), timeout=5)
        self.addCleanup(watcher.close)
        stream = watcher.makefile('rb')
        self.addCleanup(stream.close)
        self.assertTrue(stream.readline().startswith(b'* OK'))
        watcher.sendall(f'a1 LOGIN {USERNAME} {PASSWORD}\r\na2 SELECT INBOX\r\na3 IDLE\r\n'.encode())
        lines = []
        while not any(line.startswith(b'+') for line in lines):
            line = stream.readline()
            self.assertTrue(line, 'Client disconnected before IDLE')
            lines.append(line)
        self.assertTrue(any(line.startswith(b'a2 OK') for line in lines))

        invoice = 'invoice@example.test'
        bystander = 'bystander@example.test'
        fixture.request('reject', message=invoice, action='move', reject=True)
        fixture.request('reject', message=invoice, action='read', reject=True)
        fixture.request('deliver', messages=[
            {'id': invoice, 'subject': 'Invoice'}, {'id': bystander, 'subject': 'Bystander'},
        ])
        self.assertEqual(stream.readline(), b'* 2 EXISTS\r\n')

        client = imaplib.IMAP4('127.0.0.1', fixture.port, timeout=5)
        self.addCleanup(client.logout)
        client.login(USERNAME, PASSWORD)
        self.assertEqual(client.select('INBOX'), ('OK', [b'2']))
        result, uids = client.uid('SEARCH', None, 'UNSEEN')
        self.assertEqual(result, 'OK')
        first, second = uids[0].split()
        self.assertEqual(client.uid('MOVE', first, 'Archive')[0], 'NO')
        self.assertEqual(client.uid('STORE', first, '+FLAGS.SILENT', r'(\Seen)')[0], 'NO')
        self.assertEqual(client.uid('STORE', second, '+FLAGS.SILENT', r'(\Seen)')[0], 'OK')
        self.assertEqual(client.uid('MOVE', second, 'Archive')[0], 'OK')
        for action in ('read', 'move'):
            self.assertEqual(fixture.request('rejections', message=invoice, action=action), [['INBOX']])
            self.assertEqual(fixture.request('rejections', message=bystander, action=action), [])
        locations = fixture.request('inspect', ids=[invoice, bystander])
        self.assertEqual([(copy['folder'], copy['read']) for copy in locations[invoice]], [('INBOX', False)])
        self.assertEqual([(copy['folder'], copy['read']) for copy in locations[bystander]], [('Archive', True)])
        fixture.request('reject', message=invoice, action='read', reject=False)
        self.assertEqual(client.uid('STORE', first, '+FLAGS.SILENT', r'(\Seen)')[0], 'OK')


if __name__ == '__main__':
    unittest.main()
