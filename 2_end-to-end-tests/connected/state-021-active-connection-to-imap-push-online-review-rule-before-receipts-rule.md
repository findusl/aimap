# State 021 — Active connection to IMAP_PUSH (online), review rule before receipts rule

One connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is **Connected**. The two continuing subject-contains-`invoice` rules are ordered **Review invoices** (Work/Review) then **File receipts** (Work/Receipts).

## TC 021-01 — After reordering, new mail follows the last matching move rule

**Use case** — [UC 240](../../1_features/uc-240-reorder-filtering-rules.md#business-rules).

1. Deliver a fresh unread “invoice” to the inbox after the new order is visible.
2. Verify that the message is unread in Work/Receipts, absent from the inbox and Work/Review. Verify [State 021 — Active connection to IMAP_PUSH (online), review rule before receipts rule](state-021-active-connection-to-imap-push-online-review-rule-before-receipts-rule.md).

## TC 021-02 — Move a rule down and persist the order

**Use case** — [UC 240](../../1_features/uc-240-reorder-filtering-rules.md).

1. Move **Review invoices** down. Leave and reopen the rule list.
2. Verify [State 020 — Active connection to IMAP_PUSH (online), receipts rule before review rule](state-020-active-connection-to-imap-push-online-receipts-rule-before-review-rule.md).
