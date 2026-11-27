# Backend

Write the AIMAP backend in Rust.

## Storage

Use SQLite for persistent application data.

The single-operator deployment relies on local operating-system file permissions and deployment disk encryption to protect stored IMAP passwords. Create the SQLite database with owner-only file permissions. The operator must place the database, its SQLite sidecar files, and its backups on encrypted storage accessible only to the service account. Keep passwords and raw authentication material out of HTTP responses and logs.

## IMAP command completion

Resolve an ordinary IMAP command's success or failure from the completion with its own tag. A tagged status for a different command leaves the current command pending. [IMAP command tags](https://www.rfc-editor.org/rfc/rfc9051.html#section-2.2.2)

For a synchronizing literal, wait for the server's continuation before sending its octets. A tagged `BAD` for the pending command ends it as a failure while the literal is still unsent. [IMAP literal exchange](https://www.rfc-editor.org/rfc/rfc9051.html#section-4.3)

## Filtering rules

Use Rust’s default `Regex::new` configuration to check draft patterns, validate saves and compile saved text conditions for matching. This dialect supports inline flags and rejects look-around and backreferences. [Rust `regex` syntax](https://docs.rs/regex/1/regex/#syntax)

Decode and address mailbox names using the active IMAP revision. Use modified UTF-7 in rev1 compatibility mode and UTF-8 in an active rev2 session. [IMAP4rev2 mailbox naming compatibility](https://www.rfc-editor.org/rfc/rfc9051.html#appendix-A.1)

### IMAP move actions

Use native `UID MOVE` to move a message between folders. It is available through the advertised `MOVE` extension or in an active IMAP4rev2 session. A server that advertises both revisions operates in IMAP4rev1 compatibility mode until IMAP4rev2 is explicitly enabled. If native move is unavailable, report an action failure before changing the mailbox. IDLE, folder lookup and read actions can still use the connection. [IMAP MOVE](https://www.rfc-editor.org/rfc/rfc6851.html#section-3.3) · [IMAP4rev2 compatibility](https://www.rfc-editor.org/rfc/rfc9051.html#appendix-A)

UIDPLUS restricts `UID EXPUNGE` to specific UIDs. The separate `UID COPY`, flag update and expunge commands still expose intermediate changes. Another client can move or remove the source after the copy, or a later command can fail, leaving a copy in AIMAP's destination. Use a single native move to preserve the [concurrent-client behavior](../1_features/uc-009-sort-incoming-email.md#another-client-moves-the-email-out-of-the-inbox-during-evaluation). [UIDPLUS](https://www.rfc-editor.org/rfc/rfc4315.html#section-2.1)

## Rust style

The [rustfmt configuration](../.rustfmt.toml) and [Cargo lint defaults](../.cargo/config.toml) apply throughout the repository. Clippy warns when a function exceeds the [configured length threshold](../clippy.toml).
