# State 022 — Active connection to IMAP_PUSH (online), receipts rule stops evaluation

One connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is **Connected**. Both rules match subject contains `invoice`. **File receipts** is first, moves to Work/Receipts and stops after a match. **Review invoices** is second and moves to Work/Review.

## TC 022-01 — Stop before the second matching rule

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#business-rules).

1. Deliver an identified unread invoice that matches both rules.
2. Verify it is unread in Work/Receipts and absent from Work/Review and the inbox.
3. Open the connection's history. Verify exactly one entry for the invoice, the move to Work/Receipts by **File receipts**, performed by AIMAP. The unreached **Review invoices** rule contributes no entry. Verify [State 022](state-022-active-connection-to-imap-push-online-receipts-rule-stops-evaluation.md). [UC 160](../../1_features/uc-160-view-connection-action-history.md#business-rules)
