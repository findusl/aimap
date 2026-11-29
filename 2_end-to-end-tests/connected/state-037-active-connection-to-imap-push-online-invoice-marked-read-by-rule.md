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

## TC 037-08 — Read a connection's history while its mailbox is offline

**Use case** — [UC 160 — View a connection's action history](../../1_features/uc-160-view-connection-action-history.md#business-rules).

1. Open the saved connection's history. Find the **Mark as read** entry for the identified invoice. Verify it reports that AIMAP marked it read and note its subject, sender, rule title and time.
2. Return to the overview and take the IMAP server offline. When the connection shows **Reconnecting**, reload the overview and open the history. Verify the entry still shows the same details.
3. Stop the reconnecting connection. Rename it while the server is still offline. Open its history from the overview and verify the new display name and the same invoice entry. Return to the overview and verify the connection is still **Not connected**. [UC 130](../../1_features/uc-130-edit-imap-connection.md#business-rules)
4. Bring the server online and start the connection. Verify **Connected** and that the identified invoice is still read in the inbox in [State 037](state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md).

## TC 037-09 — Keep both outcomes when an edited rule runs on the same invoice

**Use case** — [UC 160 — View a connection's action history](../../1_features/uc-160-view-connection-action-history.md#business-rules).

**Fixture** — [TIME](../../8_tooling/e2e/fixtures/time/spec.md#time).

1. Open the history for the identified invoice. Locate the entry for the rule that marked it read and note the original rule title and time.
2. Set the backend wall clock to 12:00 UTC on 2 January 2100. As another mail client, mark the invoice unread again. Rename **Read invoices** to **Read billing mail**, select **Apply to previously processed mail still in the inbox**, and save. Verify the same invoice becomes read again. [UC 200 — Apply to existing inbox mail on save](../../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save)
3. Reopen the history. For this invoice, verify exactly one new entry before the original. It names **Read billing mail**, reports **Mark as read** performed by AIMAP, and shows the newly set wall time. The two entries show different visible outcome times, and the earlier entry retains its original title, time and outcome.
4. Set the backend wall clock to 12:00 UTC on 10 January 2100. Delete the renamed rule and reopen the history. Verify both entries retain their titles, times, actions, and outcomes. The connection now has no rules in [State 002](state-002-active-connection-to-imap-push-online-no-rules.md).

## TC 037-10 — Enforce edited rules on previewed mail and keep prior processing history

**Use case** — [UC 170](../../1_features/uc-170-preview-connection-sorting.md) · [UC 160](../../1_features/uc-160-view-connection-action-history.md).

1. Open the connection's only saved rule and note its title and settings. In **Action history**, note the entries for the earlier invoice.
2. As another mail client, mark the earlier invoice unread again. Enable **Dry run** and deliver an identified unread invoice with a fresh subject. Verify the new invoice has exactly one entry, a **Dry run** preview of **Mark as read** under the starting rule title. Both invoices are still unread in the inbox, and the earlier invoice's entries are unchanged.
3. Edit the rule. Append “ for filing” to its title and replace **Mark as read** with a move to Work/Receipts. Save with **Apply to previously processed mail still in the inbox** unchecked. Both invoices remain unread in the inbox.
4. Turn off **Dry run**. Verify the new invoice appears once in Work/Receipts and is still unread. The earlier invoice remains unread in the inbox. The new invoice's preview retains the starting rule title and its one new entry shows the move performed by AIMAP under the edited title. The earlier invoice's entries are unchanged.
5. Restore the starting rule settings, including the starting title, and save with the option to apply it to existing mail unchecked. Reopen the rule and verify the restored settings. Deliver a fresh unread invoice and verify it becomes read in the inbox. Use this invoice for [State 037](state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md).

## TC 037-11 — Preview an opted-in rule edit for both ordinary and dry-run processed mail

**Use case** — [UC 200 — Apply to existing inbox mail on save](../../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save) · [UC 170](../../1_features/uc-170-preview-connection-sorting.md).

1. Open the connection's only saved rule and note its title and settings. In **Action history**, note the entries for the earlier invoice.
2. Enable **Dry run**. Deliver an identified unread invoice with a fresh subject. Its sole history entry is a **Would perform** preview of **Mark as read** under the starting rule title. The earlier invoice's entries are unchanged. Both invoices are still in the inbox, with the earlier one read and the new one unread.
3. Edit the rule. Append “ for filing” to its title and replace **Mark as read** with a move to Work/Receipts. Save with **Apply to previously processed mail still in the inbox** checked.
4. Verify each invoice gains exactly one **Would perform** entry for **Move to Work/Receipts** under the edited rule title. Both invoices stay in the inbox and keep their respective read flags.
5. Turn off **Dry run**. Verify each invoice is now in Work/Receipts with its original read flag. In the history, each gains exactly one entry for the move performed by AIMAP under the edited rule title, and its earlier entries keep their original details.
6. Restore the starting rule settings, including the starting title, and save with the option to apply it to existing mail unchecked. Reopen the rule and verify the restored settings. Deliver a fresh unread invoice and verify it becomes read in the inbox. Use this invoice for [State 037](state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md).

## TC 037-12 — Enforce the complete rule order while an opted-in rule preview is pending

**Use case** — [UC 170 — Turning off dry run while a saved rule preview is pending](../../1_features/uc-170-preview-connection-sorting.md#turning-off-dry-run-while-a-saved-rule-preview-is-pending).

**Fixture** — [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider).

1. Enable **Dry run** and deliver two identified unread invoices with distinct fresh subjects. Verify each is previewed by the existing rule and stays unread in the inbox.
2. Add **File approved invoices** after the existing stop-after-match rule. Give it a true-or-false approval question with an 80% minimum confidence and a move to Work/Receipts. Opt in to running it on existing inbox mail when saving. Hold the first invoice's approval reply and arrange yes for the second. Verify the first reply is pending and the second question has yet to arrive.
3. Turn off **Dry run** with the reply held. Verify both invoices become read in the inbox. Each history contains its original read preview and a read performed by AIMAP.
4. Edit **File approved invoices** to ask a different question and apply the edit to existing inbox mail, answering no for both invoices. Once the provider answers the new question for the second invoice, verify it received only that question for the second invoice and both invoices are still read in the inbox. Delete the added rule, deliver a fresh unread invoice, and verify it becomes read under the original rule in [State 037](state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md).

## TC 037-13 — Reevaluate a rule run saved before dry run once its preview has started

**Use case** — [UC 170 — Turning off dry run while a saved rule preview is pending](../../1_features/uc-170-preview-connection-sorting.md#turning-off-dry-run-while-a-saved-rule-preview-is-pending).

**Fixture** — [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider).

1. Note the title of the only saved rule and the action history for the identified invoice. Stop the connection with dry run off and mark the invoice unread as another client.
2. Save a second rule to move approved mail to Work/Receipts, after the rule that marks invoices read and stops after a match. Opt in to sorting the existing inbox. Arrange a yes answer for the identified invoice and hold its first reply. Verify the connection stays stopped and the provider receives no new question for the invoice.
3. Enable **Dry run** and start the connection. Verify the approval question is now pending and the invoice is still unread in the inbox.
4. Turn off **Dry run** while the approval reply is held. Verify the invoice is read in the inbox by the first rule. The history keeps the earlier entries and gains exactly one performed read under the first rule. The provider has received only the held approval question for this run.
5. Delete the added rule and verify the original rule stays in place. Deliver a fresh unread invoice and verify it becomes read in the inbox in [State 037](state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md).

## TC 037-14 — Keep an opted-in preview when enforcement has yet to begin

**Use case** — [UC 170 — Sorting is stopped or interrupted](../../1_features/uc-170-preview-connection-sorting.md#sorting-is-stopped-or-interrupted) · [UC 220 — Edit a filtering rule](../../1_features/uc-220-edit-filtering-rule.md).

1. Note the title of the only saved rule and the action history for the identified invoice. Enable **Dry run**, mark the earlier invoice unread as another client, and save the same rule with **Apply to previously processed mail still in the inbox** selected.
2. Verify the earlier invoice gains a **Would perform** read entry and stays unread. Stop the connection. Turn **Dry run** off and back on while stopped and choose **Reprocess**. The invoice stays unread and its history stays the same.
3. Start the connection. Verify the invoice receives exactly one new **Would perform** read entry and stays unread. Turn off **Dry run** and verify the invoice becomes read. Its earlier entries are preserved, and it gains one performed read under the saved rule.
4. Deliver a fresh unread invoice and verify the unchanged rule marks it read in the inbox. Use the fresh invoice for [State 037](state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md).
