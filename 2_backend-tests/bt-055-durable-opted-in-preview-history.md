# BT 055 — Recover an opted-in preview after Stop interrupts a history write

**Requirements** — [UC 160 — View a connection's action history](../1_features/uc-160-view-connection-action-history.md#business-rules) · [UC 170 — Preview sorting on an IMAP connection](../1_features/uc-170-preview-connection-sorting.md#business-rules).

**Starting state** — An active [IMAP_PUSH](../8_tooling/e2e/fixtures/imap/spec.md#imap_push) connection has marked an identified invoice read using its sole rule. Dry run is on.

1. Reject writes to action history. Edit the saved rule to move the invoice to Archive and select **Apply to previously processed mail still in the inbox**. Verify the updated rule was saved and the settled preview is staged. The invoice remains read in the inbox.
2. Stop sorting while the fault is still present. Restart AIMAP using the same database, then remove the fault. Verify the connection is stopped in dry run and history contains the original performed read and the recorded preview of the move.
3. Start the connection and deliver a fresh unread control invoice. Once its move preview is recorded, verify the earlier invoice still has exactly its two entries. Both are still in the inbox.
4. Turn dry run off. Both invoices move to Archive, keeping their read flags. Verify the earlier history still contains the original two entries and records one performed move.
