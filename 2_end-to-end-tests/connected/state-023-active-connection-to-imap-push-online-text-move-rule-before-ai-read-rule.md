# State 023 — Active connection to IMAP_PUSH (online), text move rule before AI read rule

One connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is **Connected**. Its rules are **File receipts** (subject contains `invoice`, move to Work/Receipts, continue) then **Read approved mail** (“Is this approved?”, mark as read at 80% confidence or higher for yes, stop). [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) controls the second rule.

## TC 023-01 — Skip all collected actions if the AI cannot decide

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#the-ai-cannot-answer-a-required-question).

**Input variants**

- The provider explicitly cannot answer.
- The external model service is unavailable.
- The provider replies with HTTP 200 and a probability of `1.01` for yes.

1. Arrange the selected reply and deliver an unread “invoice” so the first rule matches. Observe the arranged response from the provider. The identified invoice stays unread in the inbox and is absent from Work/Receipts.
2. Set the provider to answer true for both the original and a new unread invoice. Deliver the new invoice and verify it moves to Work/Receipts and becomes read. The original stays unread in the inbox, and the provider received its question exactly once. Verify [State 028 — Failed invoice in the inbox](state-028-active-connection-to-imap-push-online-failed-invoice-in-inbox.md).

## TC 023-02 — Skip later actions after the mail server rejects a move

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#an-action-fails).

1. Set the AI answer to true. Have the IMAP fixture refuse the move for one identified unread invoice. Deliver it to the inbox and observe the fixture reject its move.
2. The invoice stays unread in the inbox. Clear the move refusal and verify [State 028 — Failed invoice in the inbox](state-028-active-connection-to-imap-push-online-failed-invoice-in-inbox.md).

## TC 023-03 — Continue sorting after the mail server rejects the read action

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#an-action-fails).

1. Have the provider answer true. Accept the move and reject the read action for one identified unread invoice. Deliver it and observe the successful move followed by the rejection at the fixture.
2. Deliver another matching invoice with both actions allowed. The new invoice is read in Work/Receipts. The failed invoice remains unread.
3. Verify the failed invoice stays in Work/Receipts and is absent from the inbox. Verify [State 023 — Active connection to IMAP_PUSH (online), text move rule before AI read rule](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md).

## TC 023-04 — Apply just the actions of the rules that match

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver two distinct unread messages. For the one with subject “invoice”, answer false to “Is this approved?”. For the one with subject “order”, answer true.
2. Verify the invoice moved to Work/Receipts and stayed unread. The order stayed in the inbox and became read. Verify [State 023 — Active connection to IMAP_PUSH (online), text move rule before AI read rule](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md).
