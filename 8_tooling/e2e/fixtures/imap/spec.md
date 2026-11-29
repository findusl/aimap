# IMAP fixtures

Each ID names a reusable IMAP server configuration. Two servers at different addresses can use the same fixture. Each can be **online** or **offline**. Unless the case or starting state says otherwise, the server is online.

Each fixture supplies settings that pass the connection editor's [input validation](../../../../1_features/uc-100-add-imap-server.md#business-rules). Once the configured transport is established, the online server accepts its configured credentials, rejects incorrect credentials, and provides access to its own mailbox after login. Separate instances can use different credentials. Taking a fixture offline and bringing it back preserves its address, settings, and mailbox. Tests can observe connection attempts while it is online.

A fixture can listen on an IPv6 interface and supply its address as a bare IPv6 literal. The same authentication and inbox-watching observations are available over that transport.

Tests can set a mailbox instance's default nonzero IMAP `UIDVALIDITY` and override it for individual folders. Use different values to distinguish the same message UID in separate mailboxes, or the same value to reproduce a coincidence across two independent accounts. The first message delivered to a fresh inbox gets UID 1. A folder keeps its configured validity across sessions and outages, including when a second address reaches the same mailbox. The server reports the requested folder's validity in selection and status, and the destination folder's validity in UID mappings for append, copy and move. The browser chain supplies different values for INBOX and Work/Receipts by default. [IMAP unique identifiers](https://www.rfc-editor.org/rfc/rfc3501.html#section-2.3.1.1) · [UIDPLUS mappings](https://www.rfc-editor.org/rfc/rfc4315.html#section-3)

When entering a display name in AIMAP, use the fixture ID unless the case supplies a name. Append a number when several connections use the same fixture ID.

## Connection security

Either fixture can serve any one of the three modes on its supplied address and port, including a non-default port. By default, both TLS modes present a certificate valid for that address and trusted by the AIMAP test deployment. For certificate failure cases, the fixture can use a certificate for the same address with an issuer that the test deployment does not trust.

| Mode | Exchange on the configured port |
| --- | --- |
| Implicit TLS | The server requires a successful TLS handshake before it sends the IMAP greeting. [Implicit TLS for IMAP](https://www.rfc-editor.org/rfc/rfc8314.html#section-3.2) |
| STARTTLS | The server greets the client in cleartext and advertises `STARTTLS`. It rejects login until the client sends `STARTTLS` and completes the TLS handshake on that connection. [IMAP STARTTLS](https://www.rfc-editor.org/rfc/rfc9051.html#section-6.2.1) |
| Unencrypted | The server greets the client and serves the mailbox in cleartext. It omits `STARTTLS` from its capabilities and rejects upgrade requests. |

For each incoming connection, tests can observe the order of any `STARTTLS` request, completed TLS handshake, and login attempt. Each login attempt shows whether it used TLS and whether it succeeded. The fixture can report a TLS negotiation ending in failure and whether the connection closed. A failed negotiation yields no authenticated mailbox session on that connection. In STARTTLS mode, the fixture requires the client to finish the upgrade before sending further IMAP commands.

Tests can configure an online fixture to refuse a connection with an initial IMAP `BYE` greeting and immediately close it before accepting any IMAP commands. The fixture reports the refusal and the closure for that connection. [IMAP BYE greeting](https://www.rfc-editor.org/rfc/rfc9051.html#section-7.1.5)

Tests can configure password authentication to use SASL PLAIN on a verified TLS connection. The fixture advertises `AUTH=PLAIN` and `LOGINDISABLED` after TLS, authenticates the supplied credentials with SASL PLAIN, and rejects the IMAP `LOGIN` command even with valid credentials. [IMAP capabilities](https://www.rfc-editor.org/rfc/rfc9051.html#section-7.2.2) · [SASL PLAIN](https://www.rfc-editor.org/rfc/rfc4616.html#section-2)

## IMAP_PUSH

New inbox messages can trigger notifications to AIMAP. Tests can place identified messages in a chosen folder before a connection starts or while its IMAP endpoint is offline, and deliver mail while AIMAP is connected. The fixture reports a message's folder and read status without altering either. It can distinguish a connection attempt from an authenticated session and report when AIMAP disconnects.

An IMAP_PUSH fixture can advertise IDLE but refuse it after authentication. It sends a tagged refusal for the IDLE command and then closes that session. The fixture records the refusal and the closure without entering IDLE. [IMAP IDLE refusal](https://www.rfc-editor.org/rfc/rfc9051.html#section-6.3.13)

Tests specify and inspect folders using their displayed paths, including ampersands and non-ASCII characters. The fixture uses canonical modified UTF-7 for folder paths over IMAP4rev1. It lists encoded folder names and accepts those wire names in folder commands. [IMAP4rev1 mailbox naming](https://www.rfc-editor.org/rfc/rfc3501.html#section-5.1.3)

An IMAP_PUSH fixture can instead serve IMAP4rev2-only sessions. It advertises `IMAP4rev2` without `IMAP4rev1`, uses UTF-8 for folder names from the start of the session, and provides the rev2 `SELECT` and `EXAMINE` responses. Native `IDLE` and `UID MOVE` are available as part of that revision. `LIST` includes `\HasNoChildren` on selectable leaves, which can receive mail. [IMAP4rev2 compatibility and naming](https://www.rfc-editor.org/rfc/rfc9051.html#appendix-A) · [IMAP4rev2 SELECT](https://www.rfc-editor.org/rfc/rfc9051.html#section-6.3.2) · [IMAP4rev2 CHILDREN attributes](https://www.rfc-editor.org/rfc/rfc9051.html#section-6.3.9.5)

Tests can deliver a message with the reversible IMAP `\Deleted` flag already set, or set or clear the flag later as another mail client. Flag changes keep the message and its UID in the same folder and preserve other flags. The fixture reports whether an identified copy has the flag set. A selected IDLE client receives the flag update even when the mailbox's message count stays the same.

For a backend race check, tests can schedule a deletion flag to be set for one identified message after the fixture composes a full body PEEK response. That response reports the original flags. The fixture keeps the same UID and reports the new flag on subsequent reads. The arrangement applies once and leaves other messages untouched.

The fixture provides the folders named in a case for its mailbox. As another mail client, it can set or clear a message's read flag, move the message, or delete it. For failure cases it can reject a specified move or flag change for one identified message, report the rejection, and restore normal service.

The fixture can refuse a single-message UID FETCH for the flags of a specified message. It reports the refusal and leaves header reads and the inbox-wide scan available.

The fixture can move an identified message as another client when AIMAP's next UID MOVE targeting that message reaches the server. The requesting client gets a tagged OK without a COPYUID, because the source UID no longer exists. The fixture reports the location through ordinary mailbox inspection. The arrangement applies once and leaves the message in the folder chosen by the other client. [IMAP UID commands](https://www.rfc-editor.org/rfc/rfc9051.html#section-6.4.9)

To arrange a concurrent read, the fixture can wait for the next IMAP `STORE` command that would mark one identified unread message read. On receiving that command, it applies the other mail client's read change and replies to the requesting client with a tagged refusal. The fixture reports the refusal, and a subsequent flag read returns the new read state. The arrangement applies once and leaves other messages' flag changes available.

To test a message disappearing during an action, the fixture can delete one identified unread message upon receiving the next IMAP STORE that would mark it read. It reports the mailbox where it received the request, deletes the message before applying the flag change, and replies with a tagged refusal that explains the message disappeared. The arrangement applies once. Before the request arrives the message remains available in its folder.

Tests can also arrange for another client to clear the read flag during the next non-silent `STORE` command that would mark one identified unread message read. The requesting session receives the read flag set by its request and then the unread flags from the other client, before the tagged successful completion. Subsequent flag reads return the unread state. The fixture reports when it has applied the concurrent change. [IMAP STORE and unsolicited flag updates](https://www.rfc-editor.org/rfc/rfc9051.html#section-6.4.6)

When the fixture provides a child path, any parent path that was never explicitly added is a hierarchy entry only. The server lists that parent with the `\Noselect` attribute, rejects selecting it, and rejects moving mail to it. A parent that is explicitly added can also receive mail. [IMAP LIST attributes](https://www.rfc-editor.org/rfc/rfc3501.html#section-7.2.2)

The fixture can make a prepared batch of messages visible in an inbox together. It can also report the stored size of an identified message in bytes, including headers and body.

For a size-boundary delivery, the fixture can fill the requested encoded message size up to 100 MiB with a CSV attachment, leaving the supplied readable text in a separate MIME part. The requested size includes headers, attachment contents and MIME separators.

## IMAP_NO_PUSH

The server lacks support for new-mail notifications.

## IMAP_SCRIPTED_PEER

The backend wire tests can start a scripted peer on a separate loopback endpoint. The peer serves one session and verifies each command before replying. For a folder lookup it opens preauthenticated and replies to `CAPABILITY`, then verifies the `LIST` request and reads its tag. It can send a deliberate `OK` or `NO` completion with a different tag, then any scripted folder rows and a completion with the actual tag. It can also send the rows and matching completion alone. [IMAP command tags](https://www.rfc-editor.org/rfc/rfc9051.html#section-2.2.2)

For a `LOGIN` transcript, the peer greets the client unauthenticated and advertises IMAP4rev1 without `LOGINDISABLED`. It checks the command prefix through the literal's octet count. It can send a matching `BAD`, close its sending side, and read up to the client's closure to detect any further bytes. For acceptance it sends a continuation, verifies exactly the agreed literal and command terminator, then sends a matching `OK` and serves the authenticated client's capability request. The peer can inject a deliberate `BAD` with an unrelated tag before the continuation. [IMAP literal exchange](https://www.rfc-editor.org/rfc/rfc9051.html#section-4.3)

For an IDLE wait, the peer opens preauthenticated, advertises IMAP4rev1 and IDLE, and acknowledges selection of an empty INBOX and entry into IDLE. It withholds unsolicited updates until the test releases a waiting EXISTS notification. Another transcript can send sequence-only flag updates during a scan and before recapturing IDLE, followed by an expunge and a sequence-only flag update in the selected inbox.

The scripted peer is compiled with the Rust backend tests because they drive the IMAP adapter directly over TCP. Its transcripts live alongside the [folder adapter tests](../../../../5_backend/src/imap/folders.rs) and the [mailbox adapter tests](../../../../5_backend/src/imap/mailbox/tests.rs). The browser fixtures use their own server implementations and endpoints.

The peer can send repeated selectable LIST rows and invalid rev1 name shifts. The mailbox transcripts can send an extra FETCH section, selected UIDVALIDITY updates and different COPYUID mappings or MOVE completion statuses. The notification transcript can omit rev1 IDLE support or acknowledge a scan followed by a new IDLE command. The peer uses an ephemeral loopback port and records unexpected commands for cases that require the client to stop.

The mailbox transcript can finish a MOVE without a mapping, omit the source UID on the subsequent flag read, and respond to a Message-ID lookup in Archive with a matching or distinct message. The test can supply an independent notification observation after the peer receives the destination FETCH and before it sends its reply.

## IMAP_COMMAND_RELAY

Backend tests for timing-sensitive IMAP interactions can route an unencrypted session through a relay in front of IMAP_PUSH. It forwards the exchange and can interrupt the first header-fetch connection while leaving the IDLE session in place. The relay reports when it made the interruption.

The relay can close the current IDLE connection while retaining the existing command connection. It can temporarily decline new sessions at the same endpoint and report an attempted connection. The test can restore new sessions without changing the mailbox.

For one mark-as-read command, the relay can forward the request to the mailbox and hold the server's reply. It reports receipt of the command and whether the client closed the command connection while the reply was held. The mailbox fixture remains available for independent inspection. Releasing the hold resumes forwarding on a still-open connection.

The relay can likewise hold the reply to the next single-message UID FETCH that requests flags without requesting headers or the message body. Inbox scans remain available.

The relay can detect a command session's attempt to select Archive. It can disconnect that session, hold the reply, or send a tagged refusal. The notification connection stays open.
