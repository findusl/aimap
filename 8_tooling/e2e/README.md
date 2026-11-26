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
fixtures across cases. The full run selects all ordinary variants before the
three scale variants. Ordinary cases also establish starting states for a
scale-only job.

### Select cases and record a run

The runner prints a generated seed. Set `AIMAP_E2E_SEED` to make the planner's
choices repeatable for the same selection and case outcomes.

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
choose a path. Each chain records its ordered cases, fixture commands with
synthetic inputs, and the first failure and remaining steps. A variant can
count toward coverage when it passes as a prerequisite. The planner searches
routes of up to 16 cases, including the target, before reporting an
unreachable variant.

### Replay a saved chain

```sh
AIMAP_E2E_SEED=mail-42 AIMAP_E2E_TRACE=.e2e-runs/mail-42.json npm test
AIMAP_E2E_REPLAY=.e2e-runs/mail-42.json npm test
AIMAP_E2E_REPLAY=.e2e-runs/mail-42.json AIMAP_E2E_REPLAY_CHAIN=2 npm test
```

Replay uses the recorded cases and variant order from a fresh start. It
defaults to the first failing chain, or the first chain when all passed. Use the
same fixture host settings as the original run. Mailbox credentials, message
IDs and scripted decisions repeat. The operating system assigns fresh ports.

### Deployments and fixtures

By default, Playwright builds the [Rust app](../../5_backend/) and the
[fixture binaries](fixtures/Cargo.toml). It starts each fresh chain with a
separate app process on a free loopback port, a temporary SQLite database and
fresh fixture processes. The app serves the interface and HTTP API from the
same origin. The runner sets its own `AIMAP_BIND` and `AIMAP_DB_PATH`. It stops
the processes and removes the temporary files after the chain. Fixture
controls use private subprocess pipes.

Check [Rust style](../../4_technical-tweaks/backend.md#rust-style) for both fixtures with

```sh
cargo fmt --manifest-path fixtures/Cargo.toml --all --check
cargo clippy --manifest-path fixtures/Cargo.toml --workspace --all-targets --all-features -- -D warnings --force-warn clippy::too_many_lines
```

To run against an existing application, set `AIMAP_BASE_URL` to the root URL
of a dedicated test deployment with no saved connections. Playwright still
manages the fixtures. It deletes the connections it created through the
browser at the end of each chain and verifies that the overview is empty
before starting another chain with fresh fixtures. Run one suite at a time
per deployment and AI fixture port.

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

Run the IMAP fixture’s wire checks with Python’s standard IMAP client.

```sh
cargo build --locked --manifest-path fixtures/Cargo.toml
python3 fixtures/imap/tests/wire.py
```

Each chain starts a fresh [decision-service fixture](fixtures/ai/spec.md).
The local app defaults to `http://127.0.0.1:43118/v1/systemone`.
`AIMAP_DECIDER_PORT` overrides the fixture port and the local app's default
URL. Set `AIMAP_DECIDER_URL` to override that URL. For an existing deployment,
configure its `AIMAP_DECIDER_URL` using the fixture address it can reach. For
a separate container, set `AIMAP_DECIDER_BIND_HOST` on the runner to its
test-network interface.
