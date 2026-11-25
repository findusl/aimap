# State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule

The connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is **Connected**. Its only saved rule, **File AI receipts**, asks “Is this a receipt?” with a minimum confidence of 80% for yes, moves matches to Work/Receipts, marks them as read, and stops after a match. [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) controls the decisions.

## TC 017-01 — Yes confidence at or above the minimum moves and marks mail read

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver four identified unread inbox messages. Give the first three yes confidences of 79%, 80% and 81%, and answer no with certainty for the fourth.
2. The messages at 80% and 81% each appear once in Work/Receipts, read. The other two stay unread in the inbox. A move does not start a new decision for the same arrival. Verify [State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 017-02 — The message stays unread in the inbox while the AI answer is pending

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Arrange for [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) to hold its reply for one identified message. Deliver that unread message to the inbox.
2. When the provider receives the question, record the elapsed time since delivery and keep its reply on hold. The message is still unread in the inbox. Verify [State 024 — Active connection to IMAP_PUSH (online), AI decision pending](state-024-active-connection-to-imap-push-online-ai-decision-pending.md). [UC 009 timing](../../1_features/uc-009-sort-incoming-email.md#timing)

## TC 017-03 — Negate a saved true-or-false AI condition

**Use case** — [UC 220](../../1_features/uc-220-edit-filtering-rule.md).

1. Edit **File AI receipts**. Negate its receipt question, leaving both actions in place. Save.
2. Reopen the details. Verify the negation applies to that question and the move and read actions are still present. Verify [State 041 — Active connection to IMAP_PUSH (online), one negated true or false AI rule](state-041-active-connection-to-imap-push-online-one-negated-true-or-false-ai-rule.md).

## TC 017-04 — Saving a rule during inbox catch-up includes the waiting invoice

**Use case** — [UC 150 — Mail already in the inbox](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox) · [UC 220 — Edit a rule](../../1_features/uc-220-edit-filtering-rule.md).

1. Stop the connection. Deliver an unread invoice while it is stopped. Start the connection and hold the receipt decision for that invoice when the provider receives the question.
2. Edit **File AI receipts**, lower the minimum confidence to 60%, select **Apply to previously processed mail still in the inbox**, and save. While the decision is held, verify that the editor shows the pending save and no save confirmation. Open the saved rule in a separate browser tab and verify its minimum confidence is still 80%. The invoice remains unread in the inbox.
3. Release the original reply as false. Have the provider give a 70% yes confidence when the saved rule asks about the invoice again. Verify the save confirmation and exactly two decisions for this invoice. Its only copy is now read in Work/Receipts. Reopen the saved rule and verify its minimum confidence is 60%.
4. Restore the minimum confidence to 80% with the option to apply it to existing mail unchecked. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).
