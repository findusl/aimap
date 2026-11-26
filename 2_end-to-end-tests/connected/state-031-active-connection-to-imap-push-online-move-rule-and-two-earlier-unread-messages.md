# State 031 — Active connection to IMAP_PUSH (online), move rule and two earlier unread messages

The online connection and saved **File receipts** rule meet [State 013 — Active connection to IMAP_PUSH (online), one text move rule](state-013-active-connection-to-imap-push-online-one-text-move-rule.md), using subject contains `invoice`. Two identified unread invoices were already in the inbox when watching began with no rules. Both are still there after saving the rule.

## TC 031-01 — Stopping the connection preserves the rule and both unread invoices

**Use case** — [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md).

1. Stop the connection. The overview shows the toggle off and the fixture observes the disconnect.
2. Verify the saved rule and both unread invoices in [State 032 — Manually stopped connection to IMAP_PUSH (online), move rule and two earlier unread messages](../manually-stopped/state-032-manually-stopped-connection-to-imap-push-online-move-rule-and-two-earlier-unread-messages.md).

## TC 031-02 — Applying a new AI rule leaves the earlier move rule idle

**Use case** — [UC 200 — Apply to existing inbox mail on save](../../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save).

1. Set [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) to answer “Is this approved?” with true for the first earlier invoice and false for the second.
2. Add **Read approved mail** after **File receipts** with that true-or-false question, **Mark as read**, and stop after a match. Select the option to apply it to previously processed inbox mail and save.
3. Verify the first invoice becomes read and the second stays unread. Both remain in the inbox even though both match **File receipts**. Verify [State 023](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md).

## TC 031-03 — Resume a saved rule's pending evaluation after stopping the connection

**Use case** — [UC 200 — Apply to existing inbox mail on save](../../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save) and [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md).

1. Have [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) hold the answer to “Is this approved?” for the first invoice and answer false for the second. Add **Read approved mail** as in TC 031-02 and apply it to previously processed inbox mail. Confirm the save and wait until AI_DECIDER has the first question on hold. The first invoice is still unread in the inbox.
2. Stop the connection with that question still unanswered. Verify **Not connected** and that the first invoice is still unread in the inbox. Move the second invoice unread to Archive through another mail client. Have AI_DECIDER answer true for any new questions about either invoice.
3. Start the connection. Verify **Connected** and a new approval question for the first invoice. Verify that the first invoice becomes read in the inbox and the second stays unread in Archive. The two saved rules and the active connection meet [State 023](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md).

## TC 031-04 — A later opted-in save skips an invoice whose previous run failed

**Use case** — [UC 200 — Apply to existing inbox mail on save](../../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save) · [UC 009 — Sorting errors](../../1_features/uc-009-sort-incoming-email.md#sorting-errors).

**Input variants** — Use [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) to report it cannot answer for the first invoice, or have the provider answer true and the [IMAP fixture](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) refuse to mark the first invoice read.

1. Arrange the selected failure for the first earlier invoice. Set the provider to answer true for the second.
2. Add **Read approved mail** as in TC 031-02 and opt in to applying it to previously processed inbox mail. Verify the save confirmation, the selected failure for the first invoice, and that the second invoice becomes read. Both stay in the inbox, with the first unread.
3. As another mail client, mark the second invoice unread. Have the provider answer true for both invoices and let the mailbox accept actions for both. Open **Read approved mail** for editing, select the opt-in again, and save. Verify the save confirmation.
4. Verify that the second invoice becomes read again and the first is still unread in the inbox. Verify both saved rules and [State 028](state-028-active-connection-to-imap-push-online-failed-invoice-in-inbox.md).
