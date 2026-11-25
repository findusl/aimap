# AIMAP

AIMAP sorts incoming email in existing IMAP mailboxes. In the browser, you can manage connections and set ordered rules that match text or use an AI decision service. Rules can move messages to folders and mark them as read. Changes appear in your usual mail client.

## Run locally

Install Rust 1.89 or later with Cargo and a C toolchain for bundled SQLite. Run this command from the repository root.

```sh
cargo run --locked --manifest-path 5_backend/Cargo.toml
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080) and add your IMAP account. The server must support new-mail notifications. Moving messages also requires native IMAP move support. [Add an IMAP server](1_features/uc-100-add-imap-server.md) · [IMAP move actions](4_technical-tweaks/backend.md#imap-move-actions)

Edit the existing connection to keep its processing history when the same mailbox changes address or login, and add a new connection for a different mailbox. [Edit an IMAP connection](1_features/uc-130-edit-imap-connection.md)

Text rules work without an AI service. To use AI conditions, set `AIMAP_DECIDER_URL` to the complete System One endpoint URL. Set `AIMAP_DECIDER_TIMEOUT_MS` to override the 30-second request deadline. For a private IMAP certificate authority, set `AIMAP_IMAP_CA_FILE` to its PEM trust bundle. [Backend settings](5_backend/README.md) · [AI decision service](4_technical-tweaks/ai-decision-service.md)

## Deployment

The browser interface is for a single operator. Use its default loopback binding for local access and run one AIMAP process per database. Set `AIMAP_DB_PATH` to a location on encrypted storage. Restrict the database directory and backups to the service account, and keep backups on encrypted storage too. [Storage requirements](4_technical-tweaks/backend.md#storage)

## Verify changes

- Use Playwright to exercise the app with a disposable deployment and IMAP and AI fixtures. [Browser acceptance tests](8_tooling/e2e/README.md)
- Run backend checks for timing, recovery, and IMAP protocol behavior. [Backend checks](5_backend/README.md#backend-tests)

The written specifications define what AIMAP does and how to exercise it. [Use cases](1_features/) · [Web interface contract](3_web_interface/ui-contract.md) · [Specification layout](AGENTS.md)
