# State 028 — Active connection to IMAP_PUSH (online), failed move in inbox

The connection and two ordered rules meet [State 023 — Active connection to IMAP_PUSH (online), text move rule before AI read rule](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md). For one identified matching invoice, [IMAP_PUSH](../imap-fixtures.md#imap_push) rejected the move and observed the message stay unread in the inbox. Both actions would now succeed and the provider answers true.

## TC 028-01 — Sort a later invoice after an earlier move failed

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#an-action-fails).

1. Deliver a different identified unread invoice and let both actions succeed.
2. Verify that the new invoice is read in Work/Receipts. The earlier invoice is still unread in the inbox. Verify [State 028 — Active connection to IMAP_PUSH (online), failed move in inbox](state-028-active-connection-to-imap-push-online-failed-move-in-inbox.md).

## TC 028-02 — Stop the connection after a failed move

**Use case** — [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md).

1. Stop the connection from the overview. Verify its toggle is off and the fixture sees the connection close.
2. The earlier invoice is still unread in the inbox. Verify [State 029 — Manually stopped connection to IMAP_PUSH (online), failed move in inbox](../manually-stopped/state-029-manually-stopped-connection-to-imap-push-online-failed-move-in-inbox.md).

## TC 028-03 — Applying a rule to processed mail skips a failed invoice

**Use case** — [UC 220 — Edit a filtering rule](../../1_features/uc-220-edit-filtering-rule.md#business-rules).

1. Deliver an unread message with subject `order` and a true approval answer. Wait for **Read approved mail** to mark it read in the inbox, then use the fixture as another client to mark it unread again.
2. Set true approval answers for both the order and the failed invoice. Edit **Read approved mail**, select the option to apply it to previously processed inbox mail, and save.
3. The order becomes read again. The failed invoice stays unread in the inbox even though it would pass the approval condition. Verify [State 028](state-028-active-connection-to-imap-push-online-failed-move-in-inbox.md).
