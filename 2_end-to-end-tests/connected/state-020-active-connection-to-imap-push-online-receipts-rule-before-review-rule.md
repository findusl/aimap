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

## TC 020-05 — A move back to the inbox is part of the original arrival

**Use case** — [UC 009 — Sort incoming email](../../1_features/uc-009-sort-incoming-email.md#business-rules).

**Fixture** — [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider).

1. Add **Return receipts to the inbox** at position 3. Ask “Is this a receipt?” with a minimum confidence of 80% for yes. Move matches to INBOX, mark them read, and stop after a match. Verify the save confirmation.
2. Deliver an identified unread message with subject “invoice”. Have the provider answer yes on its first receipt decision and no on any later request for this message. The invoice becomes read in the inbox.
3. Deliver a second unread invoice. Have the provider answer no for it. Verify the second invoice appears unread in Work/Review, and then verify the first invoice is still read in the inbox and the provider received only one question about it.
4. Delete **Return receipts to the inbox** and verify the original order and settings in [State 020](state-020-active-connection-to-imap-push-online-receipts-rule-before-review-rule.md).

## TC 020-06 — Move the invoice after another mail client makes it read

**Use case** — [UC 009 — Sort incoming email](../../1_features/uc-009-sort-incoming-email.md#business-rules).

1. Edit **File receipts** to mark matches read instead of moving them. Leave **Continue after match** on and **Review invoices** in second position. Verify the edit confirmation.
2. Arrange for another mail client to mark the next identified invoice read while the [IMAP fixture](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) refuses AIMAP's request to mark it read. Deliver that invoice unread, then verify the refusal at the fixture.
3. Deliver a second unread invoice with normal service. Verify that both invoices move to Work/Review and are read.
4. Open the connection's history. For each invoice, verify exactly one **Mark as read** entry under **File receipts**. The first shows **Already done** and the second shows **Performed by AIMAP**. Both moves to Work/Review show **Performed by AIMAP**. [UC 160](../../1_features/uc-160-view-connection-action-history.md#business-rules)
5. Restore the first rule's move action to Work/Receipts and remove **Mark as read**. Verify the original order and settings in [State 020](state-020-active-connection-to-imap-push-online-receipts-rule-before-review-rule.md).

## TC 020-07 — Skip the move when another mail client undoes the read during the request

**Use case** — [UC 009 — An action fails](../../1_features/uc-009-sort-incoming-email.md#an-action-fails).

1. Edit **File receipts** to mark matches read instead of moving them. Leave **Continue after match** on and **Review invoices** in second position. Verify the edit confirmation.
2. Arrange for another mail client to clear the read flag on the next identified invoice during AIMAP's request to mark it read. Deliver that invoice unread and verify that the [IMAP fixture](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) applied the concurrent change before completing the request.
3. Deliver a second unread invoice with normal service. Verify it moves to Work/Review and is read. Verify the first invoice is still unread in the inbox.
4. Restore the first rule's move action to Work/Receipts and remove **Mark as read**. Verify the original order and settings in [State 020](state-020-active-connection-to-imap-push-online-receipts-rule-before-review-rule.md).
