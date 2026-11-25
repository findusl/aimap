# Browser tests

The browser tests use Node.js 20 or later, npm, Rust 1.89 or later with Cargo,
and the `openssl` CLI with support for `req -addext`.
From the repository root, install the test runner and headless Chromium once.

```sh
cd 8_tooling/e2e
npm ci
npx playwright install --only-shell chromium
```

Run the suite from this directory.

```sh
npm test
```

By default, Playwright builds and starts the [Rust app](../../5_backend/) on a
free loopback port. The app serves the browser interface and HTTP API from the
same origin. Each run uses a fresh temporary SQLite database. Playwright shuts
down the app and removes the temporary files afterward. The local runner sets
its own `AIMAP_BIND` and `AIMAP_DB_PATH`.

Playwright also builds the Rust fixture binaries from the [fixture workspace](fixtures/Cargo.toml).
Each test launches the fixtures it uses and shuts them down afterward. Playwright's
fixture controls use private subprocess pipes.

The current runner sets up each acceptance case independently. The planned runner
reuses verified states across cases as specified in [End-to-end test chains](test-chains.md).

Check [Rust style](../../4_technical-tweaks/backend.md#rust-style) for both fixtures with

```sh
cargo fmt --manifest-path fixtures/Cargo.toml --all --check
cargo clippy --manifest-path fixtures/Cargo.toml --workspace --all-targets --all-features -- -D warnings --force-warn clippy::too_many_lines
```

To run against an existing application, set `AIMAP_BASE_URL` to the root URL
of a dedicated test deployment with no saved connections. Playwright still
manages the fixtures. The cases share the deployment, so run one suite at a
time with the configured single worker.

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
`AIMAP_IMAP_SECOND_HOST` to a second name for that interface for cases that
exercise a change of server address.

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

AI cases start their own [decision-service fixture](fixtures/ai/spec.md).
The local app defaults to `http://127.0.0.1:43118/v1/systemone`.
`AIMAP_DECIDER_PORT` overrides the fixture port and the local app's default
URL. Set `AIMAP_DECIDER_URL` to override that URL. For an existing deployment,
configure its `AIMAP_DECIDER_URL` using the fixture address it can reach. For
a separate container, set `AIMAP_DECIDER_BIND_HOST` on the runner to its
test-network interface.
