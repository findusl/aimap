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

Run these commands from the repository root. The Rust tests cover retry scheduling with a virtual clock, IMAP4rev2 folder discovery, native IMAP move support, IMAP command completion tags, and synchronizing literal rejection. [BT 002](../2_backend-tests/bt-002-automatic-imap-reconnect-backoff.md) · [BT 004](../2_backend-tests/bt-004-imap-rev2-quoted-folder-paths.md) · [BT 005](../2_backend-tests/bt-005-imap-move-capability.md) · [BT 007](../2_backend-tests/bt-007-imap-command-completion-tag.md) · [BT 008](../2_backend-tests/bt-008-imap-synchronizing-literal-rejection.md)

```sh
cargo test --locked --manifest-path 5_backend/Cargo.toml
```

The Python integration tests start the backend and external fixtures on loopback with temporary databases. They cover [history-write recovery (BT 001)](../2_backend-tests/bt-001-processing-history-write-recovery.md), [decision timeout (BT 003)](../2_backend-tests/bt-003-ai-decision-timeout.md), and [evaluation recovery (BT 006)](../2_backend-tests/bt-006-imap-evaluation-recovery.md). The HTTP contract checks cover [connection drafts (BT 010)](../2_backend-tests/bt-010-connection-draft-validation.md), [rule requests (BT 011)](../2_backend-tests/bt-011-rule-request-contract.md), [start results (BT 012)](../2_backend-tests/bt-012-http-start-results.md), [start recovery (BT 013)](../2_backend-tests/bt-013-http-start-recovery.md), [queued saves (BT 014)](../2_backend-tests/bt-014-http-rule-save-status.md), and [connection status after a sorting error (BT 015)](../2_backend-tests/bt-015-http-sorting-failure-status.md).

```sh
cargo build --locked --manifest-path 5_backend/Cargo.toml --target-dir 5_backend/target
cargo build --locked --manifest-path 8_tooling/e2e/fixtures/Cargo.toml --target-dir 8_tooling/e2e/fixtures/target -p aimap-imap-fixture -p aimap-ai-fixture
python3 -B -m unittest discover -s 5_backend/tests
```
