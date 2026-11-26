# State 019 — Active connection to IMAP_PUSH (online), one mixed rule

The connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is **Connected**. Its only rule, **Read checked invoices**, marks mail as read and stops after a match. Its **All** group contains three conditions.

- Subject contains `invoice`.
- “Is payment due?” checks yes at a minimum of 80%.
- **NOT** “Which category fits?” with options Spam and Business, checking Spam at a minimum of 80%.

[AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) supplies answers by question and message.

## TC 019-01 — Mail is marked read only when the text and both AI conditions match

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver four unread messages with the following inputs and provider answers.
   - Invoice, payment due, Business at 95% → read.
   - Invoice, payment due, Spam at 80% → unread.
   - Invoice, payment not due, Business at 95% → unread.
   - Order, payment due, Business at 95% → unread.
   Use lowercase `invoice` in the invoice subjects and `order` in the order subject. Make the other choice's confidence the complement of the returned choice.
2. Verify the four flags in the inbox. Check the results independently of the order in which AIMAP evaluates the conditions. Verify [State 019 — Active connection to IMAP_PUSH (online), one mixed rule](state-019-active-connection-to-imap-push-online-one-mixed-rule.md).

## TC 019-02 — An unanswered negated AI question leaves the invoice unread

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#the-ai-cannot-answer-a-required-question).

1. Deliver three identified unread invoices. Answer true to “Is payment due?” for each. Have the provider respond to the category question as follows.
   - Report that the question cannot be answered.
   - Reply with HTTP 200 and probabilities Business 75% and Spam 5%.
   - Reply with HTTP 200 and probabilities Notice 95% and Spam 5%. Notice is outside the rule's choices.
   All three invoices stay unread in the inbox.
2. Deliver another unread invoice. Answer true and give Business 95% and Spam 5%. The new invoice becomes read in the inbox while the three earlier invoices stay unread. Verify [State 019 — Active connection to IMAP_PUSH (online), one mixed rule](state-019-active-connection-to-imap-push-online-one-mixed-rule.md).
