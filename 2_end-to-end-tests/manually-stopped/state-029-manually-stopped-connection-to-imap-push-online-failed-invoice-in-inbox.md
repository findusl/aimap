# State 029 — Manually stopped connection to IMAP_PUSH (online), failed invoice in inbox

The overview shows the connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) switched off. It has the rules and identified failed invoice from [State 028](../connected/state-028-active-connection-to-imap-push-online-failed-invoice-in-inbox.md).

## TC 029-01 — On resume, only the new invoice is moved and marked read

**Use case** — [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox).

**Input variants** — Reach this state by stopping the connection after each failure in [TC 023-01](../connected/state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md#tc-023-01--skip-all-collected-actions-if-the-ai-cannot-decide) and after the refused move in [TC 023-02](../connected/state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md#tc-023-02--skip-later-actions-after-the-mail-server-rejects-a-move).

1. While the connection is stopped, set [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) to answer true for a new matching invoice and deliver it unread. Verify that both the new invoice and the previously failed invoice are unread in the inbox.
2. Start the connection from the overview. Verify it shows **Connected**.
3. Verify the new invoice moves to Work/Receipts and becomes read. Save **File receipts** with the option to apply it to previously processed inbox mail selected. Its save confirmation establishes that catch-up has finished. [UC 150 — Mail already in the inbox](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox)
4. The original invoice is still unread in the inbox. Across the failure and the completed catch-up, the provider received its approval question exactly once. Verify [State 028](../connected/state-028-active-connection-to-imap-push-online-failed-invoice-in-inbox.md).
