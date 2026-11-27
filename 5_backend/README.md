# AIMAP backend

From the repository root, run `cargo run --locked --manifest-path 5_backend/Cargo.toml` and open the URL printed by the server.

| Setting | Default |
| --- | --- |
| `AIMAP_BIND` | `127.0.0.1:8080` |
| `AIMAP_DB_PATH` | `5_backend/aimap.sqlite3` in the checkout |
| `AIMAP_IMAP_CA_FILE` | The operating system's TLS trust store. Set a path to a PEM bundle to use a dedicated trust store for IMAP. |
| `AIMAP_DECIDER_URL` | Unset. Supply the complete System One endpoint URL to evaluate AI rules. |
| `AIMAP_DECIDER_TIMEOUT_MS` | `30000` milliseconds for each decision request. |

Run one AIMAP process per database. Protect the database directory and backups with service-account-only access and place them on encrypted storage. AIMAP sets the database file mode to `0600` on Unix. The local web service is intended for a single operator.

## Backend tests

The notification test [BT 040](../2_backend-tests/bt-040-idle-waits-for-new-mail.md) uses a scripted IMAP peer. The Python test [BT 041](../2_backend-tests/bt-041-ai-readable-body.md) verifies readable email evidence at the external decision provider.

Run these commands from the repository root. The Rust tests cover retry scheduling with a virtual clock, IMAP4rev2 folder discovery, native IMAP move support, IMAP command completion tags, and synchronizing literal rejection. [BT 002](../2_backend-tests/bt-002-automatic-imap-reconnect-backoff.md) · [BT 004](../2_backend-tests/bt-004-imap-rev2-quoted-folder-paths.md) · [BT 005](../2_backend-tests/bt-005-imap-move-capability.md) · [BT 007](../2_backend-tests/bt-007-imap-command-completion-tag.md) · [BT 008](../2_backend-tests/bt-008-imap-synchronizing-literal-rejection.md)

```sh
cargo test --locked --manifest-path 5_backend/Cargo.toml
```

The Python [backend integration tests](../2_backend-tests/) start the backend and external fixtures on loopback with temporary databases.

```sh
cargo build --locked --manifest-path 5_backend/Cargo.toml --target-dir 5_backend/target
cargo build --locked --manifest-path 8_tooling/e2e/fixtures/Cargo.toml --target-dir 8_tooling/e2e/fixtures/target -p aimap-imap-fixture -p aimap-ai-fixture
python3 -B -m unittest discover -s 5_backend/tests
```
