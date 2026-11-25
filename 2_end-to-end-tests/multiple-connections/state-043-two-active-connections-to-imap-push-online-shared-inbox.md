# State 043 — Two active connections to IMAP_PUSH (online), shared inbox

Two separately named connections show **Connected** to the same [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) inbox. Both match subjects containing `invoice`. One connection marks matches as read. The other moves them to Work/Receipts.

## TC 043-01 — Process an invoice already handled by the other connection

**Use case** — [UC 009 — Processing history](../../1_features/uc-009-sort-incoming-email.md#business-rules).

1. Stop the connection that files invoices. Verify its toggle is off and the connection that marks them read is still **Connected**.
2. Deliver an identified unread message with subject `invoice`. Wait until the fixture finds that message read in the inbox.
3. Restart the filing connection. Verify it moves that same message to Work/Receipts, still read and absent from the inbox. Both connections show **Connected** again in [State 043](state-043-two-active-connections-to-imap-push-online-shared-inbox.md). [UC 150 — Mail already in the inbox](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox)
