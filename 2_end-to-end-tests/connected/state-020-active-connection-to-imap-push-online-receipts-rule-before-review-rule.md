# State 020 — Active connection to IMAP_PUSH (online), receipts rule before review rule

One connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is **Connected**. Its list shows **File receipts** first (move to Work/Receipts) and **Review invoices** second (move to Work/Review). Both match subject contains `invoice` and continue after a match.

## TC 020-01 — The last matching move rule determines the final folder

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#business-rules).

1. Deliver a new unread inbox message with subject “invoice”. Leave the frontend idle while the service handles it.
2. Verify that the message ends up only in Work/Review and stays unread. Verify [State 020 — Active connection to IMAP_PUSH (online), receipts rule before review rule](state-020-active-connection-to-imap-push-online-receipts-rule-before-review-rule.md).

## TC 020-02 — Moving a rule up preserves the new order and leaves earlier mail in place

**Use case** — [UC 240](../../1_features/uc-240-reorder-filtering-rules.md).

1. Deliver a matching message and wait until it is in Work/Review. Open the rule list and verify the first rule cannot move up and the last cannot move down.
2. Move **Review invoices** up. Reopen the rules view and verify [State 021 — Active connection to IMAP_PUSH (online), review rule before receipts rule](state-021-active-connection-to-imap-push-online-review-rule-before-receipts-rule.md). The earlier message is still in Work/Review.

## TC 020-03 — Change the first rule to stop after a match

**Use case** — [UC 220](../../1_features/uc-220-edit-filtering-rule.md).

1. Edit **File receipts**, turn off **Continue after match** and save.
2. Reopen its details and the list. Verify the order is intact and reach [State 022 — Active connection to IMAP_PUSH (online), receipts rule stops evaluation](state-022-active-connection-to-imap-push-online-receipts-rule-stops-evaluation.md).

## TC 020-04 — Delete one of two rules and keep its neighbor

**Use case** — [UC 230](../../1_features/uc-230-delete-filtering-rule.md).

1. Choose **Delete rule** on **Review invoices**. Verify the dialog identifies that title and confirm the deletion.
2. Reopen the rule list. Only **File receipts** remains at position 1. Verify its condition, action and continue setting in [State 013 — Active connection to IMAP_PUSH (online), one text move rule](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).
