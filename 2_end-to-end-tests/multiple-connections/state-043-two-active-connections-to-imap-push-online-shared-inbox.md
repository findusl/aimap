# State 043 — Two active connections to IMAP_PUSH (online), shared inbox

Two separately named connections show **Connected** to the same [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) inbox. Both match subjects containing `invoice`. One connection marks matches as read. The other moves them to Work/Receipts.

## TC 043-01 — Process an invoice already handled by the other connection

**Use case** — [UC 009 — Processing history](../../1_features/uc-009-sort-incoming-email.md#business-rules).

1. Stop the connection that files invoices. Verify its toggle is off and the connection that marks them read is still **Connected**.
2. Deliver an unread message with a fresh subject containing `invoice`. Wait until the fixture finds that message read in the inbox.
3. Restart the filing connection. Verify it moves that same message to Work/Receipts, still read and absent from the inbox. Both connections show **Connected** again. [UC 150 — Mail already in the inbox](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox)
4. Open each connection's history from the overview and verify its display name. For this invoice, the filing connection shows exactly one entry, the move to Work/Receipts performed by AIMAP. The other connection shows exactly one entry, **Mark as read** performed by AIMAP. Verify [State 043](state-043-two-active-connections-to-imap-push-online-shared-inbox.md). [UC 160](../../1_features/uc-160-view-connection-action-history.md#business-rules)
