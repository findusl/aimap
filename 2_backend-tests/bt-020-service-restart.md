# BT 020 — Resume an active account after a service restart

**Requirements** — [UC 150 — Resume after a service interruption](../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox) and [UC 110 — View IMAP connections](../1_features/uc-110-view-imap-connections.md).

**Starting state** — Save two connections to separate online [IMAP_PUSH](../8_tooling/e2e/fixtures/imap/spec.md#imap_push) mailboxes. Each has the same rule to mark invoices read. Stop one connection using the public connection API. Deliver an unread invoice to the active account and verify its rule marks that invoice read.

1. Terminate AIMAP while preserving its data directory. The active account's mailbox observes the service disconnecting. Take that server offline, clear the previously handled invoice's read flag, and deliver a new unread invoice to both accounts.
2. Start a fresh AIMAP process using the same data. Verify it opens successfully. Through the connection and rule API, verify both identities, saved settings and rules are present. The active account reports `reconnecting` while its server is unavailable. The stopped account reports `notConnected`.
3. Bring the active account's server online. Without sending another Start, verify the connection reports `connected`, the service is watching the inbox, and the invoice delivered during the interruption becomes read. Deliver a fresh invoice and verify it also becomes read.
4. Verify the previously handled invoice remains unread and the stopped account's invoice stays unread. The stopped account's server has received no connection attempts since the process restart.
