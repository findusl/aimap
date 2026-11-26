# State 037 — Active connection to IMAP_PUSH (online), invoice marked read by rule

The connection and its **Read invoices** rule meet [State 014 — Active connection to IMAP_PUSH (online), one mark as read rule](state-014-active-connection-to-imap-push-online-one-mark-as-read-rule.md). An identified invoice delivered unread has become read in the inbox. The fixture retains its identity for subsequent cases.

## TC 037-01 — Resume sorting and mark only the new invoice as read

**Use case** — [UC 150 — Mail already in the inbox](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox).

1. Stop the connection from the overview. Verify the toggle is off, the fixture sees AIMAP disconnect and the earlier invoice is still read in the inbox.
2. With the connection stopped, use the fixture as another mail client to mark the earlier invoice unread. Deliver a different unread invoice matching the same rule. Verify both are unread in the inbox.
3. Start the connection and verify the overview shows **Connected**. Wait for the new invoice to become read in the inbox, then verify the earlier invoice is still unread there.
4. Use the newly marked invoice as the identified message for [State 037](state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md).

## TC 037-02 — Saving an edit applies the new move action to a processed invoice

**Use case** — [UC 220 — Edit a filtering rule](../../1_features/uc-220-edit-filtering-rule.md#business-rules).

1. Edit **Read invoices**. Rename it **File and read invoices** and add a move to Work/Receipts. Check **Apply to previously processed mail still in the inbox**. Verify the identified read invoice is still in the inbox before saving.
2. Save. Verify that same invoice is read in Work/Receipts and absent from the inbox. Reopen **Edit rule** and verify the checkbox is unchecked again. The destination is [State 015](state-015-active-connection-to-imap-push-online-one-move-and-mark-as-read-rule.md).

## TC 037-03 — Saving an edit without opting in affects only new arrivals

**Use case** — [UC 220 — Edit a filtering rule](../../1_features/uc-220-edit-filtering-rule.md#business-rules).

1. Edit **Read invoices**. Rename it **File and read invoices** and add a move to Work/Receipts. Verify the option to apply it to previously processed inbox mail is unchecked and save it that way.
2. Deliver a fresh unread invoice. When it is read in Work/Receipts, verify the earlier read invoice is still in the inbox. The destination is [State 015](state-015-active-connection-to-imap-push-online-one-move-and-mark-as-read-rule.md).

## TC 037-04 — Leaving a checked rule edit discards the requested run

**Use case** — [UC 220 — Edit a filtering rule](../../1_features/uc-220-edit-filtering-rule.md#business-rules).

1. Edit **Read invoices**, add a move to Work/Receipts and select the option to apply it to previously processed inbox mail. Use browser Back before saving.
2. Reopen the editor. Verify the move action is absent, the checkbox is unchecked and the identified read invoice is still in the inbox. The destination is [State 037](state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md).

## TC 037-05 — Changing the server address preserves processing history

**Use case** — [UC 130 — Edit an IMAP connection](../../1_features/uc-130-edit-imap-connection.md#business-rules).

**Fixture** — A second server address reaches the same live IMAP_PUSH mailbox.

1. As another mail client, mark the previously sorted invoice unread. Edit the saved connection, change only its server address to the second address, and save. Verify the updated connection reconnects to that mailbox.
2. Rename **Read invoices** to **Read relocated invoices** and save with **Apply to previously processed mail still in the inbox** unchecked. The confirmation establishes that [inbox catch-up has finished](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox). The earlier invoice is still unread.
3. Deliver a fresh unread invoice. Verify it becomes read in the inbox and the earlier one stays unread. Restore the original rule title. The new invoice is the identified message for [State 037](state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md) at the updated address.

## TC 037-06 — Retry an opted-in edit after the mailbox becomes unavailable

**Use case** — [UC 200 — The service cannot check the inbox for an opted-in save](../../1_features/uc-200-create-filtering-rule.md#the-service-cannot-check-the-inbox-for-an-opted-in-save) · [UC 220](../../1_features/uc-220-edit-filtering-rule.md).

1. Edit **Read invoices**. Rename it **File and read invoices**, add a move to Work/Receipts, and select **Apply to previously processed mail still in the inbox**.
2. Take the mailbox offline and submit the edit. Verify the editor reports the inbox check failed and keeps the edited settings and opt-in ready to retry. The invoice is still read in the inbox. Open the saved rule in a separate browser tab and verify **Read invoices** still has only the read action.
3. Bring the mailbox back online and wait for the connection to resume. Save the retained draft. Verify the update confirmation and that the earlier invoice is now read in Work/Receipts and absent from the inbox. Verify [State 015](state-015-active-connection-to-imap-push-online-one-move-and-mark-as-read-rule.md).

## TC 037-07 — Renaming a connection preserves an opted-in rule run

**Use case** — [UC 200 — Apply to existing inbox mail on save](../../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save) · [UC 130 — Edit an IMAP connection](../../1_features/uc-130-edit-imap-connection.md).

**Fixture** — [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) holds the receipt decision for the identified invoice and answers no for other previously processed mail.

1. Edit **Read invoices** to match the rule in [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md). Select **Apply to previously processed mail still in the inbox** and save. Verify the save confirmation and that the AI reply is pending. The invoice is still read in the inbox.
2. Arrange the same true receipt answer if the service asks about the invoice again. Edit the connection, append “ renamed” to its display name, and save. Verify the connection shows its new name and is **Connected**.
3. Release the held receipt reply as true if the request is still open. Verify the invoice is read in Work/Receipts and absent from the inbox. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md) under the new connection name.
