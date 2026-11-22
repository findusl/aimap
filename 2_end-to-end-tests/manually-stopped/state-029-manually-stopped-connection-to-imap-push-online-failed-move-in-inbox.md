# State 029 — Manually stopped connection to IMAP_PUSH (online), failed move in inbox

The overview shows the connection to [IMAP_PUSH](../imap-fixtures.md#imap_push) switched off. It has the rules and identified failed invoice from [State 028 — Active connection to IMAP_PUSH (online), failed move in inbox](../connected/state-028-active-connection-to-imap-push-online-failed-move-in-inbox.md). The server is online and accepts both actions.

## TC 029-01 — On resume, only the new invoice is moved and marked read

**Use case** — [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox).

1. While the connection is stopped, set [AI_DECIDER](../ai-fixtures.md#ai_decider) to answer true for a new matching invoice and deliver it unread. Verify that both the new invoice and the previously failed invoice are unread in the inbox.
2. Start the connection from the overview. Verify it shows **Connected**.
3. Verify the new invoice moves to Work/Receipts and becomes read. The previously failed invoice stays unread in the inbox. The destination is [State 023 — Active connection to IMAP_PUSH (online), text move rule before AI read rule](../connected/state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md). [UC 009 — An action fails](../../1_features/uc-009-sort-incoming-email.md#an-action-fails)
