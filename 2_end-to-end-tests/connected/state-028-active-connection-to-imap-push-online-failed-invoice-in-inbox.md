# State 028 — Active connection to IMAP_PUSH (online), failed invoice in inbox

The connection and rules meet [State 023](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md). One matching invoice remains unread in the inbox after its AI decision or a mailbox action failed. Its approval question reached the provider once. The provider now answers true for it and the mailbox accepts both actions.

## TC 028-01 — Sort a later invoice after an earlier failure

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#sorting-errors).

1. Deliver a different identified unread invoice and let both actions succeed.
2. Verify that the new invoice is read in Work/Receipts. The earlier invoice is still unread in the inbox. Verify [State 028](state-028-active-connection-to-imap-push-online-failed-invoice-in-inbox.md).

## TC 028-02 — Stop the connection after an invoice failed

**Use case** — [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md).

1. Stop the connection from the overview. Verify its toggle is off and the fixture sees the connection close.
2. The earlier invoice is still unread in the inbox. Verify [State 029 — Stopped connection with a failed invoice](../manually-stopped/state-029-manually-stopped-connection-to-imap-push-online-failed-invoice-in-inbox.md).

## TC 028-03 — Applying a rule to processed mail skips a failed invoice

**Use case** — [UC 220 — Edit a filtering rule](../../1_features/uc-220-edit-filtering-rule.md#business-rules).

1. Deliver an unread message with subject `order` and a true approval answer. Wait for **Read approved mail** to mark it read in the inbox, then use the fixture as another client to mark it unread again.
2. Set true approval answers for both the order and the failed invoice. Edit **Read approved mail**, select the option to apply it to previously processed inbox mail, and save.
3. The order becomes read again. The failed invoice stays unread in the inbox even though it would pass the approval condition. Verify [State 028](state-028-active-connection-to-imap-push-online-failed-invoice-in-inbox.md).

## TC 028-04 — See which action failed and which action it prevented

**Use case** — [UC 160 — View a connection's action history](../../1_features/uc-160-view-connection-action-history.md#business-rules).

**Starting condition** — Both rules matched the identified invoice and the server refused its move, as in [TC 023-02](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md#tc-023-02--skip-later-actions-after-the-mail-server-rejects-a-move).

1. Open the connection's history. Verify exactly two entries for the failed invoice. The move to Work/Receipts by **File receipts** shows **Failed** and explains that the mail server refused the move.
2. The **Mark as read** entry for **Read approved mail** shows **Skipped** and explains that the earlier move failed. Verify the invoice remains unread in the inbox in [State 028](state-028-active-connection-to-imap-push-online-failed-invoice-in-inbox.md).

## TC 028-05 — See why a matched rule was skipped when a later decision failed

**Use case** — [UC 160 — View a connection's action history](../../1_features/uc-160-view-connection-action-history.md#business-rules).

**Starting condition** — **File receipts** matched the identified invoice and the provider could not answer **Read approved mail**, as in [TC 023-01](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md#tc-023-01--skip-all-collected-actions-if-the-ai-cannot-decide). Use each of the three provider replies from that case.

1. Open the connection's history. Verify the failed invoice has exactly one entry, the intended move to Work/Receipts by **File receipts**. Its outcome is **Skipped** and the reason identifies the unanswered approval question.
2. Verify there is no **Mark as read** entry for this invoice. It remains unread in the inbox in [State 028](state-028-active-connection-to-imap-push-online-failed-invoice-in-inbox.md).
