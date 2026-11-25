# AIMAP backend

From the repository root, run `cargo run --locked --manifest-path 5_backend/Cargo.toml` and open the URL printed by the server.

| Setting | Default |
| --- | --- |
| `AIMAP_BIND` | `127.0.0.1:8080` |
| `AIMAP_DB_PATH` | `5_backend/aimap.sqlite3` in the checkout |
| `AIMAP_IMAP_CA_FILE` | The operating system's TLS trust store. Set a path to a PEM bundle to use a dedicated trust store for IMAP. |

Run one AIMAP process per database. Protect the database directory and backups with service-account-only access and place them on encrypted storage. AIMAP sets the database file mode to `0600` on Unix. The local web service is intended for a single operator.

## Backend tests

Run these commands from the repository root. The [BT 002](../2_backend-tests/bt-002-automatic-imap-reconnect-backoff.md) tests verify retry scheduling with a virtual clock.

```sh
cargo test --locked --manifest-path 5_backend/Cargo.toml supervisor::reconnect
```

The integration test for [BT 001](../2_backend-tests/bt-001-processing-history-write-recovery.md) starts the backend and the IMAP fixture on loopback with a temporary database.

```sh
cargo build --locked --manifest-path 5_backend/Cargo.toml --target-dir 5_backend/target
cargo build --locked --manifest-path 8_tooling/e2e/fixtures/Cargo.toml --target-dir 8_tooling/e2e/fixtures/target -p aimap-imap-fixture
python3 -B -m unittest discover -s 5_backend/tests
```
