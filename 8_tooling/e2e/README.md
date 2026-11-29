# Browser tests

The browser tests use Node.js 20 or later, npm, Rust 1.89 or later with Cargo,
and the `openssl` CLI with support for `req -addext`.
From the repository root, install the test runner and headless Chromium once.

```sh
cd 8_tooling/e2e
npm ci
npx playwright install --only-shell chromium
```

Run the full suite from this directory.

```sh
npm test
```

The runner follows the [end-to-end test chains](test-chains.md). Each chain starts
in verified State 001 and carries its live deployment, browser session and
fixtures across cases. A full run completes ordinary work before the scale
phase and keeps the live state of any chain that continues across the boundary.
Ordinary cases also establish starting states for a scale-only job.

By default, one chain runs at a time. Set `AIMAP_E2E_WORKERS=2` or
`AIMAP_E2E_WORKERS=4` to run independent chains concurrently.

```sh
AIMAP_E2E_WORKERS=4 AIMAP_E2E_SEED=mail-42 npm test
```

The runner plans the same numbered chains for all worker counts. A single
chain's cases still run in sequence. Playwright's worker setting is separate
from this pool.

### Select cases and record a run

The runner prints a generated seed. Set `AIMAP_E2E_SEED` to make the plan's
choices repeatable for the same selection. Recovery plans additionally use
the executed outcomes.

```sh
AIMAP_E2E_GROUP=ordinary AIMAP_E2E_SEED=mail-42 npm test
AIMAP_E2E_GROUP=scale AIMAP_E2E_SEED=mail-42 npm test
```

Set `AIMAP_E2E_CASE` to a comma-separated list of Markdown case IDs to test
those cases and their variants. Add `/variant name` to an ID to select a single
variant using its name from the runner output or report. Prerequisites still run
through the same browser cases.

```sh
AIMAP_E2E_SEED=edit-42 AIMAP_E2E_CASE=003-01,029-01 npm test
AIMAP_E2E_CASE='003-01/after edit / keep stored password' npm test
```

The JSON report in `.e2e-runs/` lists every selected variant as passed, failed
or unexecuted. The run also prints the report's path. Set `AIMAP_E2E_TRACE` to
choose a path. Use distinct report paths and Playwright output directories
when running separate suites. Each numbered chain records its plan and live
case order, roles, phase, connections, fixture commands, and remaining work
after a failure. Relative times and listening ports help inspect overlap
between chains. A live pass counts toward coverage even when it happens as a
prerequisite. The planner searches routes of up to 16 cases, including the
target, before reporting an unreachable variant.

A failure stops the affected chain while independent chains finish. The
runner makes a bounded recovery plan from fresh deployments for remaining
coverage. The original failure stays in the report and still fails the run.

### Replay a saved chain

```sh
AIMAP_E2E_SEED=mail-42 AIMAP_E2E_TRACE=.e2e-runs/mail-42.json npm test
AIMAP_E2E_REPLAY=.e2e-runs/mail-42.json npm test
AIMAP_E2E_REPLAY=.e2e-runs/mail-42.json AIMAP_E2E_REPLAY_CHAIN=2 npm test
```

Replay uses the recorded cases and variant order from a fresh start. It
defaults to the first chain with a recorded case failure, or the first chain
with a completed case. Use the same fixture host settings as the original run.
Mailbox credentials, message IDs and scripted decisions repeat. The operating
system assigns fresh managed ports.

### Deployments and fixtures

By default, Playwright builds the [Rust app](../../5_backend/) and the
[fixture binaries](fixtures/Cargo.toml). It starts each fresh chain with a
separate app process on a free loopback port, a temporary SQLite database and
fresh fixture processes. Browser contexts have separate storage. The app
serves the interface and HTTP API from the same origin. The runner sets its
own `AIMAP_BIND` and `AIMAP_DB_PATH`. It stops the processes and removes the
temporary files after the chain. Fixture controls use private subprocess pipes.

Check [Rust style](../../4_technical-tweaks/backend.md#rust-style) for the fixtures with

```sh
cargo fmt --manifest-path fixtures/Cargo.toml --all --check
cargo clippy --manifest-path fixtures/Cargo.toml --workspace --all-targets --all-features -- -D warnings --force-warn clippy::too_many_lines
```

To run against an existing application, set `AIMAP_BASE_URL` to the root URL
of a dedicated test deployment with no saved connections. Playwright still
manages the fixtures. It deletes the connections it created through the
browser at the end of each chain and verifies that the overview is empty
before starting another chain with fresh fixtures. Cleanup identifies a confirmed
connection by its Filtering rules link. After an interrupted save, cleanup
verifies the saved host, port, and username in the editor before deleting the
entry. Use one chain worker and
one suite at a time per external deployment and AI fixture port.
The [storage fault case](../../2_end-to-end-tests/connected/state-013-active-connection-to-imap-push-online-one-text-move-rule.md#tc-013-12--a-failed-stop-leaves-the-connection-active)
is available only on runner-managed deployments. The stop-during-reconnect case
uses the [time fixture](fixtures/time/spec.md#time) on managed deployments and
observes the full retry window in real time on an existing deployment.

```sh
AIMAP_BASE_URL=http://127.0.0.1:8080/ \
  AIMAP_IMAP_TLS_CERT=/path/to/fixture-cert.pem \
  AIMAP_IMAP_TLS_KEY=/path/to/fixture-key.pem \
  npm test
```

Mailbox cases start [disposable IMAP servers](fixtures/imap/spec.md) on the runner. By default the
application reaches them on loopback. When the application runs in a separate
container, set `AIMAP_IMAP_BIND_HOST` to the runner's test-network interface
and `AIMAP_IMAP_HOST` to its address as seen by the application. Set
`AIMAP_IMAP_SECOND_HOST` to a distinct second name or address that reaches the
same interface for cases that change the server address.

The IPv6 connection-test case uses `::1` by default and requires IPv6
connectivity between the application and fixture. For separate network
namespaces, set `AIMAP_IMAP_IPV6_BIND_HOST` to the runner's IPv6 interface and
`AIMAP_IMAP_IPV6_HOST` to the bare IPv6 address the application can reach.

The default runner creates a temporary CA and a server certificate for the
fixture address. It configures only the AIMAP test process to trust the CA
via `AIMAP_IMAP_CA_FILE`. For TLS cases against an existing deployment, set
`AIMAP_IMAP_TLS_CERT` and `AIMAP_IMAP_TLS_KEY` on the runner to the fixture's PEM
certificate chain and private key. The certificate must cover `AIMAP_IMAP_HOST`,
and the deployment must trust its issuer. The untrusted-certificate cases
generate a fresh self-signed certificate for the same address.

Full raw-message fetches work for multipart mail and attached `message/rfc822`
messages. Requests for their MIME structure or individual numbered body
parts return IMAP `NO [CANNOT]`.

Run the independent fixture checks with Python's standard library.

```sh
cargo build --locked --manifest-path fixtures/Cargo.toml
python3 fixtures/imap/tests/wire.py
python3 fixtures/ai/tests/wire.py
python3 fixtures/storage/tests/contract.py
```

Each chain starts a fresh [decision-service fixture](fixtures/ai/spec.md).
For a managed app the fixture defaults to an OS-assigned port, and the
runner points that app to its fixture's `http://127.0.0.1:<port>/v1/systemone`
URL. A fixed `AIMAP_DECIDER_PORT` or an `AIMAP_DECIDER_URL` override requires
one chain worker. The fixture defaults to port 43118 when you set a custom
URL or use an external app. Configure an external app's `AIMAP_DECIDER_URL`
with the fixture address and port it can reach. For a separate container, set
`AIMAP_DECIDER_BIND_HOST` on the runner to its test-network interface.

### Mutation testing

Use the [backend mutation runner](mutation/README.md) to measure which
framework-generated changes the live acceptance chains detect.

See [visual regression tests](visual-tests.md) for the eight local screenshot comparisons and reference review workflow.
