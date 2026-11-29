import json
import os
from pathlib import Path
import subprocess
import sys
import time
import unittest
from urllib.error import HTTPError
from urllib.parse import urljoin
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / '8_tooling/e2e/fixtures/imap/tests'))
sys.path.insert(1, str(ROOT / '8_tooling/e2e/fixtures/ai/tests'))
from wire import Fixture, PASSWORD, USERNAME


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
    return send_json('POST', url, data)


def send_json(method, url, data):
    return urlopen(
        Request(url, method=method, data=json.dumps(data).encode(), headers={'Content-Type': 'application/json'}),
        timeout=12,
    )


def request_json(address, method, route, data=None):
    body = json.dumps(data).encode() if data is not None else None
    headers = {'Content-Type': 'application/json'} if body is not None else {}
    request = Request(urljoin(address, route), data=body, headers=headers, method=method)
    try:
        response = urlopen(request, timeout=12)
    except HTTPError as error:
        response = error
    with response:
        payload = response.read()
        return response.status, json.loads(payload) if payload else None, response.headers


def get_json(url):
    with urlopen(url, timeout=12) as response:
        return json.load(response)


def wait_for(description, condition):
    deadline = time.monotonic() + 5
    while not (result := condition()):
        if time.monotonic() >= deadline:
            raise AssertionError(f'Timed out waiting for {description}')
        time.sleep(0.025)
    return result


def stop_backend(backend):
    if backend.poll() is None:
        backend.terminate()
        try:
            backend.wait(timeout=5)
        except subprocess.TimeoutExpired:
            backend.kill()
            backend.wait()


def start_backend(test, directory, **settings):
    path, address, output, _ = start_backend_process(test, directory, **settings)
    return path, address, output


def start_backend_process(test, directory, *, stderr=None, **settings):
    path = directory / 'aimap.sqlite3'
    output = directory / 'backend.log'
    binary = ROOT / '5_backend/target/debug' / ('aimap.exe' if os.name == 'nt' else 'aimap')
    env = {**os.environ, 'AIMAP_BIND': '127.0.0.1:0', 'AIMAP_DB_PATH': str(path), **settings}
    with output.open('w') as log:
        backend = subprocess.Popen([binary], env=env, stdout=log, stderr=stderr if stderr is not None else subprocess.STDOUT)
    test.addCleanup(stop_backend, backend)

    def address():
        test.assertIsNone(backend.poll(), f'Backend exited during startup:\n{output.read_text()}')
        prefix = 'AIMAP listening on '
        lines = output.read_text().splitlines()
        return next((line.removeprefix(prefix) for line in lines if line.startswith(prefix)), '')

    return path, wait_for('the backend address', address), output, backend


CONNECTIONS = '/api/connections'


def connection_draft(mailbox, name='HTTP test mailbox'):
    return dict(
        displayName=name, serverAddress='127.0.0.1', port=mailbox.port,
        security='unencrypted', useLogin=True, username=USERNAME, password=PASSWORD,
    )


def rule_draft(title, position=1, *, condition=None, actions=None):
    return dict(
        title=title, position=position, continueAfterMatch=False, match='all',
        conditions=[condition or dict(kind='text', field='subject', comparison='contains', value='invoice')],
        actions=actions or dict(markAsRead=True),
    )


class HttpContractTest(unittest.TestCase):
    def request(self, method, route, data=None, *, expected):
        status, body, headers = request_json(self.address, method, route, data)
        self.assertEqual(status, expected, f'{method} {route} returned {body!r}')
        return body, headers
