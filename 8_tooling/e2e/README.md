# Browser tests

The browser tests use Node.js 20 or later, npm, and Rust 1.89 or later with Cargo.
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

Playwright builds the Rust fixture binaries from the [fixture workspace](fixtures/Cargo.toml)
at the start of a run. Each test launches the services it uses and shuts them
down afterward. Playwright's fixture controls use private subprocess pipes.

The current runner sets up each acceptance case independently. The planned runner
reuses verified states across cases as specified in [End-to-end test chains](test-chains.md).

Check [Rust style](../../4_technical-tweaks/backend.md#rust-style) for both fixtures with

```sh
cargo fmt --manifest-path fixtures/Cargo.toml --all --check
cargo clippy --manifest-path fixtures/Cargo.toml --workspace --all-targets --all-features -- -D warnings --force-warn clippy::too_many_lines
```

The runner serves `6_frontend/` at `http://127.0.0.1:4173` for the duration
of the run. The blank page can pass the smoke test. To run just that test,
use `npm test -- smoke.spec.ts`.

To run the acceptance cases against an application, point the runner at a
dedicated test deployment with no saved connections. The cases share that
deployment, so run one suite at a time with the configured single worker.

```sh
AIMAP_BASE_URL=http://127.0.0.1:8080/aimap/ npm test
```

Mailbox cases start [disposable IMAP servers](fixtures/imap/spec.md) on the runner. By default the
application reaches them on loopback. When the application runs in a separate
container, set `AIMAP_IMAP_BIND_HOST` to the runner's test-network interface
and `AIMAP_IMAP_HOST` to its address as seen by the application. Set
`AIMAP_IMAP_SECOND_HOST` to a second name for that interface for cases that
exercise a change of server address.

For an IMAP fixture using implicit TLS or STARTTLS, set `AIMAP_IMAP_TLS_CERT`
and `AIMAP_IMAP_TLS_KEY` to the runner's PEM certificate chain and private key.
The certificate must cover the address AIMAP uses to reach the fixture, and
the AIMAP test deployment must trust its issuer.

Full raw-message fetches work for multipart mail and attached `message/rfc822`
messages. Requests for their MIME structure or individual numbered body
parts return IMAP `NO [CANNOT]`.

Run the IMAP fixture’s wire checks with Python’s standard IMAP client.

```sh
cargo build --locked --manifest-path fixtures/Cargo.toml
python3 fixtures/imap/tests/wire.py
```

AI cases start their own [decision-service fixture](fixtures/ai/spec.md).
Configure the AIMAP test deployment with
`AIMAP_DECIDER_URL=http://127.0.0.1:43118/v1/systemone`. For a separate
container, use the runner’s reachable address in that URL and set
`AIMAP_DECIDER_BIND_HOST` on the runner to its test-network interface.
`AIMAP_DECIDER_PORT` overrides the fixture port.
