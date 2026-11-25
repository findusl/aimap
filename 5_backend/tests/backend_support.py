import json
import os
from pathlib import Path
import subprocess
import sys
import time
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / '8_tooling/e2e/fixtures/imap/tests'))
from wire import Fixture, PASSWORD, USERNAME


def post_json(url, data):
    return urlopen(
        Request(url, data=json.dumps(data).encode(), headers={'Content-Type': 'application/json'}),
        timeout=12,
    )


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
    path = directory / 'aimap.sqlite3'
    output = directory / 'backend.log'
    binary = ROOT / '5_backend/target/debug' / ('aimap.exe' if os.name == 'nt' else 'aimap')
    env = {**os.environ, 'AIMAP_BIND': '127.0.0.1:0', 'AIMAP_DB_PATH': str(path), **settings}
    with output.open('w') as log:
        backend = subprocess.Popen([binary], env=env, stdout=log, stderr=subprocess.STDOUT)
    test.addCleanup(stop_backend, backend)

    def address():
        test.assertIsNone(backend.poll(), 'Backend exited during startup')
        prefix = 'AIMAP listening on '
        lines = output.read_text().splitlines()
        return next((line.removeprefix(prefix) for line in lines if line.startswith(prefix)), '')

    return path, wait_for('the backend address', address), output
