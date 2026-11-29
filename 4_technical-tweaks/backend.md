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

Report repeated identical selectable LIST names once. A displayed path must identify a single wire mailbox before it can be offered as a destination. When a rev1 name is valid UTF-8 but contains an invalid modified UTF-7 shift, preserve the original wire spelling. [LIST responses](https://www.rfc-editor.org/rfc/rfc9051.html#section-6.3.9.3) · [Modified UTF-7](https://www.rfc-editor.org/rfc/rfc3501.html#section-5.1.3)

### IMAP message reads

Read message data for the requested UID and BODY section. A text rule requests a header subset and an AI rule requests the complete message. An extra BODY section cannot replace the requested value. [IMAP FETCH attributes](https://www.rfc-editor.org/rfc/rfc9051.html#section-6.4.5.1)

If the server reports a different UIDVALIDITY while a mailbox selection is already established, end the current operation with an identity failure. Abandon that command session so a flag recheck cannot use the old UID on it. [IMAP message identifiers](https://www.rfc-editor.org/rfc/rfc9051.html#section-2.3.1.1)

For live arrival scans, read UIDs with their flags and exclude messages marked `\Deleted` before fetching rule inputs. Apply unsolicited flag updates in wire order, using the selected mailbox's sequence-to-UID mapping when an update omits the UID. A flag update received during the scan or before IDLE is acknowledged affects the resulting snapshot. [UC 009 — The email is marked for deletion](../1_features/uc-009-sort-incoming-email.md#the-email-is-marked-for-deletion) · [IMAP FETCH updates](https://www.rfc-editor.org/rfc/rfc3501.html#section-7.4.2)

### IMAP move actions

Use native `UID MOVE` to move a message between folders. It is available through the advertised `MOVE` extension or in an active IMAP4rev2 session. A server that advertises both revisions operates in IMAP4rev1 compatibility mode until IMAP4rev2 is explicitly enabled. If native move is unavailable, report an action failure before changing the mailbox. IDLE, folder lookup and read actions can still use the connection. [IMAP MOVE](https://www.rfc-editor.org/rfc/rfc6851.html#section-3.3) · [IMAP4rev2 compatibility](https://www.rfc-editor.org/rfc/rfc9051.html#appendix-A)

UIDPLUS restricts `UID EXPUNGE` to specific UIDs. The separate `UID COPY`, flag update and expunge commands still expose intermediate changes. Another client can move or remove the source after the copy, or a later command can fail, leaving a copy in AIMAP's destination. Use a single native move to preserve the [concurrent-client behavior](../1_features/uc-009-sort-incoming-email.md#another-client-moves-the-email-out-of-the-inbox-during-evaluation). [UIDPLUS](https://www.rfc-editor.org/rfc/rfc4315.html#section-2.1)

Use a matching single-UID COPYUID mapping to locate the moved message for subsequent actions. A UID range with equal endpoints identifies one UID. If there is no usable mapping and the source is absent, preserve whether the server acknowledged or refused the command, with no confirmed destination UID. A successful tagged UID MOVE reply can also indicate a no-op for a UID that is already gone. Apply the [action history attribution rules](../1_features/uc-160-view-connection-action-history.md#business-rules) before reporting the result. [UIDPLUS mappings](https://www.rfc-editor.org/rfc/rfc4315.html#section-3) · [IMAP UID commands](https://www.rfc-editor.org/rfc/rfc9051.html#section-6.4.9)

## Rust style

The [rustfmt configuration](../.rustfmt.toml) and [Cargo lint defaults](../.cargo/config.toml) apply throughout the repository. Clippy warns when a function exceeds the [configured length threshold](../clippy.toml).

## IMAP SASL PLAIN fields

When using SASL PLAIN, encode the username and password as UTF-8 fields delimited by NUL. Reject either field containing NUL before transmitting the credentials and report login failure. [RFC 4616 section 2](https://www.rfc-editor.org/rfc/rfc4616.html#section-2)

## Starting saved-rule actions after cancellation

Check for a pending Stop immediately before claiming an evaluated replay for its mailbox actions. If Stop is pending, leave the replay available for the next start. Treat a closed cancellation channel as a stop signal at this boundary. [UC 150 — Stop](../1_features/uc-150-start-or-stop-imap-connection.md#business-rules) · [UC 200 — Apply to existing inbox mail on save](../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save)

## Mailbox identity of an opted-in rule capture

Before saving a rule run against existing inbox mail, verify that the captured set came from the current mailbox target. A previous target's capture cannot create a job after the target has changed, even when both mailboxes report the same UID and UIDVALIDITY. [UC 200 — Apply to existing inbox mail on save](../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save)
