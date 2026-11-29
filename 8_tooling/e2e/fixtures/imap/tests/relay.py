"""IMAP_COMMAND_RELAY, specified in ../spec.md."""

import select
import re
import socket
import socketserver
import threading


class RelayHandler(socketserver.BaseRequestHandler):
    def handle(self):
        if self.server.refuse_connections.is_set():
            self.server.refused_connection.set()
            return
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
                        if not self.forward_command(line, peer):
                            return

    def forward_command(self, line, peer):
        relay = self.server
        if relay.drop_headers and b'BODY.PEEK[HEADER.FIELDS' in line and not relay.dropped_fetch.is_set():
            relay.dropped_fetch.set()
            return False

        peer.sendall(line + b'\n')
        if line.endswith(b' IDLE\r'):
            relay.watcher = self.request
        if relay.hold_read.is_set() and b' UID STORE ' in line and rb'+FLAGS (\Seen)' in line:
            relay.hold_read.clear()
            relay.read_held.set()
            if not self.wait_for_release(relay.release_read):
                relay.abandoned_read.set()
                return False
        if relay.hold_flags.is_set() and re.search(rb' UID FETCH [0-9]+ \(UID FLAGS\)\r$', line):
            relay.hold_flags.clear()
            relay.flags_held.set()
            return self.wait_for_release(relay.release_flags)
        return True

    def wait_for_release(self, release):
        while not release.wait(0.02):
            ready, _, _ = select.select([self.request], [], [], 0)
            if ready and not self.request.recv(1, socket.MSG_PEEK):
                return False
        return True


class ImapRelay(socketserver.ThreadingTCPServer):
    daemon_threads = True

    def __init__(self, port, *, drop_headers=False):
        super().__init__(('127.0.0.1', 0), RelayHandler)
        self.target = ('127.0.0.1', port)
        self.drop_headers = drop_headers
        self.dropped_fetch = threading.Event()
        self.refuse_connections = threading.Event()
        self.refused_connection = threading.Event()
        self.hold_read = threading.Event()
        self.read_held = threading.Event()
        self.release_read = threading.Event()
        self.abandoned_read = threading.Event()
        self.hold_flags = threading.Event()
        self.flags_held = threading.Event()
        self.release_flags = threading.Event()
        self.watcher = None
        self.thread = threading.Thread(target=self.serve_forever, kwargs={'poll_interval': 0.025})
        self.thread.start()

    @property
    def port(self):
        return self.server_address[1]

    def close_watcher(self):
        if self.watcher is None:
            raise AssertionError('No IDLE command reached the relay')
        self.watcher.shutdown(socket.SHUT_RDWR)

    def close(self):
        self.release_read.set()
        self.release_flags.set()
        self.shutdown()
        self.server_close()
        self.thread.join()
