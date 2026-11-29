# BT 046 — A stopped connection preserves a completed action during a history write failure

**Requirement** — [UC 160 — View a connection's action history](../1_features/uc-160-view-connection-action-history.md#business-rules).

1. Start a connection with a subject rule that files invoices. Deliver a matching invoice and verify its recorded move. Arrange for SQLite to reject action history inserts, deliver a second matching invoice, and observe that AIMAP moves it to the target. Verify AIMAP encounters the history write failure.
2. Stop the connection and restart the AIMAP process with the same SQLite database while the history write is failing. Open the stopped connection's history. Verify both moves are visible under their original rule and respective subjects.
3. Restore writes and reopen the history. Verify both records and their timestamps are unchanged, and starting the connection yields no duplicate or repeated move.
