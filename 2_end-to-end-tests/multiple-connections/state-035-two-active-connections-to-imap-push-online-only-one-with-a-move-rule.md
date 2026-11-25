# State 035 — Two active connections to IMAP_PUSH (online), only one with a move rule

The overview shows two active connections to separate online instances of [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push). Only the first connection's rule list shows **File receipts**, which matches subject contains `invoice` and moves matches to Work/Receipts. The other list shows **No saved rules**. Both mailboxes have Work/Receipts.

## TC 035-01 — Apply the rule only to mail in its own account

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver a separate identified unread message with subject “your invoice” to each inbox.
2. Verify the first mailbox's invoice is unread in its Work/Receipts folder. The other invoice stays unread in the second mailbox's inbox. Check each by its identity and verify [State 035 — Two active connections to IMAP_PUSH (online), only one with a move rule](state-035-two-active-connections-to-imap-push-online-only-one-with-a-move-rule.md).

## TC 035-02 — Delete the rule from its owning account

**Use case** — [UC 230](../../1_features/uc-230-delete-filtering-rule.md).

1. Delete **File receipts** from the first connection and confirm. Reopen both connections’ rule lists.
2. Both lists show **No saved rules**, and both IMAP connections are still active. Verify [State 011 — Two active connections to IMAP_PUSH (online), no rules](state-011-two-active-connections-to-imap-push-online-no-rules.md).

## TC 035-03 — All 100 active connections sort successive arrivals

**Use case** — [UC 009 — Sort incoming email](../../1_features/uc-009-sort-incoming-email.md).

1. Through the frontend, add 98 connections to separate [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) mailboxes. Give the second original connection and each new connection the same **File receipts** rule as the first. Verify that the overview shows all 100 as **Connected** and that all 100 mailboxes have an active AIMAP session at the same time. [UC 100](../../1_features/uc-100-add-imap-server.md) · [UC 200](../../1_features/uc-200-create-filtering-rule.md)
2. Deliver one uniquely identified unread message with subject `invoice` to each inbox. Verify each invoice appears once in its own mailbox’s Work/Receipts folder, still unread and absent from its inbox.
3. After all 100 moves succeed, keep every connection active and deliver a fresh unread invoice to each inbox. Verify the same result for each new invoice.
4. Through the frontend, delete the 98 added connections and remove the rule from the second original connection. Verify [State 035](state-035-two-active-connections-to-imap-push-online-only-one-with-a-move-rule.md).
