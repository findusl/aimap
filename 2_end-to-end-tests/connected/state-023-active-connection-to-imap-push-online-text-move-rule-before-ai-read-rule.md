# State 023 — Active connection to IMAP_PUSH (online), text move rule before AI read rule

One connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is **Connected**. Its rules are **File receipts** (subject contains `invoice`, move to Work/Receipts, continue) then **Read approved mail** (“Is this approved?”, mark as read at 80% confidence or higher for yes, stop). [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) controls the second rule.

## TC 023-01 — Skip all collected actions if the AI cannot decide

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#the-ai-cannot-answer-a-required-question).

**Required next case**: TC 028-05

**Input variants**

- The provider explicitly cannot answer.
- The external model service is unavailable.
- The provider replies with HTTP 200 and a probability of `1.01` for yes.

1. Arrange the selected reply and deliver an unread message with a fresh subject containing `invoice` so the first rule matches. Observe the arranged response from the provider. The identified invoice stays unread in the inbox and is absent from Work/Receipts.
2. Set the provider to answer true for both the original and a new unread invoice. Deliver the new invoice and verify it moves to Work/Receipts and becomes read. The original stays unread in the inbox, and the provider received its question exactly once. Verify [State 028 — Failed invoice in the inbox](state-028-active-connection-to-imap-push-online-failed-invoice-in-inbox.md).

## TC 023-02 — Skip later actions after the mail server rejects a move

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#an-action-fails).

**Required next case**: TC 028-04

1. Set the AI answer to true. Have the IMAP fixture refuse the move for an unread message with a fresh subject containing `invoice`. Deliver it to the inbox and observe the fixture reject its move.
2. The invoice stays unread in the inbox. Clear the move refusal and verify [State 028 — Failed invoice in the inbox](state-028-active-connection-to-imap-push-online-failed-invoice-in-inbox.md).

## TC 023-03 — Continue sorting after the mail server rejects the read action

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md#an-action-fails).

1. Have the provider answer true. Accept the move and reject the read action for an unread message with a fresh subject containing `invoice`. Deliver it and observe the successful move followed by the rejection at the fixture.
2. Deliver another matching invoice with a different fresh subject and both actions allowed. The new invoice is read in Work/Receipts. The failed invoice remains unread.
3. Verify the failed invoice stays in Work/Receipts and is absent from the inbox. Open the connection's action history. For the failed invoice, verify exactly two entries. The move to Work/Receipts by **File receipts** was performed by AIMAP. **Mark as read** by **Read approved mail** failed, with the mail server's refusal given as the reason. For the later invoice, both actions were performed by AIMAP. Verify [State 023](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md). [UC 160](../../1_features/uc-160-view-connection-action-history.md#business-rules)

## TC 023-04 — Apply just the actions of the rules that match

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver two distinct unread messages. For the one with subject “invoice”, answer false to “Is this approved?”. For the one with subject “order”, answer true.
2. Verify the invoice moved to Work/Receipts and stayed unread. The order stayed in the inbox and became read. Verify [State 023 — Active connection to IMAP_PUSH (online), text move rule before AI read rule](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md).

## TC 023-05 — See when each rule performed an action on successive invoices

**Use case** — [UC 160 — View a connection's action history](../../1_features/uc-160-view-connection-action-history.md).

**Fixture** — [TIME](../../8_tooling/e2e/fixtures/time/spec.md#time).

1. Set the backend wall time to 08:00 UTC on 1 January 2026. Deliver an unread message with a fresh subject containing `invoice` from `billing@shop.test`. Hold the approval reply. Set the wall time to 09:00 UTC on 2 January, answer yes, and verify the invoice is read in Work/Receipts.
2. Deliver an unread order with a fresh reference in its subject and answer no. Then deliver a second unread invoice with the first invoice's subject from `billing@vendor.test`. Hold the approval reply. Set the wall time to 10:00 UTC on 3 January, answer yes, and verify the second invoice is read in Work/Receipts. Verify the order remains unread in the inbox.
3. Open the connection's action history. Verify exactly four entries for the shared subject. The two entries for the vendor are ahead of the two for the shop. For each invoice, **Mark as read** by **Read approved mail** and the move to Work/Receipts by **File receipts** both show **Performed by AIMAP**, the correct sender address, and the wall time set when its approval reply was released. Verify the order reference has no entry. Verify that the two invoices show different visible outcome times.
4. Set the wall time to 12:00 UTC on 10 January. Reopen the history and verify that both invoices still show their original outcome times. Verify [State 023](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md).

## TC 023-06 — Recognize a move another client already completed

**Use case** — [UC 160 — View a connection's action history](../../1_features/uc-160-view-connection-action-history.md#business-rules).

1. Deliver an unread message with a unique Message-ID and a fresh subject containing `invoice`. When the provider receives its approval question, hold the reply. At this point **File receipts** has already matched.
2. As another mail client, move the invoice to Work/Receipts. Verify its only copy is unread there and release the approval reply as no if still open. Repeat with a second unread invoice, moving it to Personal/Keep while its approval reply is held. Place another message with the second invoice's subject and sender but a different Message-ID in Work/Receipts. Verify the second invoice itself stays unread in Personal/Keep. [UC 009 — Another client moves the email out of the inbox](../../1_features/uc-009-sort-incoming-email.md#another-client-moves-the-email-out-of-the-inbox-during-evaluation)
3. Open the history. For each invoice verify exactly one entry, the intended move to Work/Receipts by **File receipts**. The first shows **Already done**. The second shows **Skipped** and explains that the message had left the inbox. Verify each invoice remains in the folder the other client chose in [State 023](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md).

## TC 023-07 — See the failed read attempt when the invoice disappears during it

**Use case** — [UC 160 — View a connection's action history](../../1_features/uc-160-view-connection-action-history.md#business-rules).

1. Have the provider answer yes for an unread invoice with a fresh subject. Arrange for another client to delete it when the IMAP fixture receives AIMAP's request to mark it read. Deliver it to the inbox. Verify that the fixture received and refused that request in Work/Receipts and that no copy remains.
2. Deliver a distinct unread invoice with both actions allowed. Verify it becomes read in Work/Receipts.
3. Open the connection's history. Verify exactly two entries for the deleted invoice. The move to Work/Receipts by **File receipts** shows **Performed by AIMAP**. **Mark as read** by **Read approved mail** shows **Failed** and explains that the message disappeared. The mailbox still has no copy of the original invoice, and the connection remains in [State 023](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md).

## TC 023-08 — Keep the skipped action when sorting stops during evaluation

**Use case** — [UC 160](../../1_features/uc-160-view-connection-action-history.md#business-rules) · [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md).

1. Deliver an unread invoice with a fresh subject and hold the later rule's approval reply. Verify the provider has received the question. Stop the connection from the overview and verify **Not connected** and that the invoice remains unread in the inbox.
2. Open the history. Verify the only entry for this invoice is the move to Work/Receipts by **File receipts**, marked **Skipped** with an explanation that sorting stopped.
3. Arrange a true approval reply and restart. Verify the invoice becomes read in Work/Receipts. Reopen the history and verify the skipped entry remains alongside two new performed entries for the move and **Mark as read**. Verify [State 023](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md).

## TC 023-09 — Reprocess a preview that skipped an action after an AI error

**Use case** — [UC 170](../../1_features/uc-170-preview-connection-sorting.md) · [UC 160](../../1_features/uc-160-view-connection-action-history.md).

1. Turn on **Dry run**. Deliver an identified unread invoice with a fresh subject and have the provider reject its approval question. Verify the invoice remains unread in the inbox. Its sole history entry is the move to Work/Receipts by **File receipts**, marked **Dry run** and **Skipped** with the rule evaluation failure given as the reason.
2. Arrange a yes answer and choose **Reprocess**. Verify the provider receives a second question for the same invoice. The history adds **Would perform** entries for the move and **Mark as read** under the respective rules and retains the skipped entry with its reason. The invoice remains unread in the inbox.
3. Turn off **Dry run** and verify the invoice is now read in Work/Receipts. Verify [State 023](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md).

## TC 023-10 — Continue previewing after a message leaves during reprocessing

**Use case** — [UC 170 — The user wants another preview](../../1_features/uc-170-preview-connection-sorting.md#the-user-wants-another-preview) · [UC 009 — Another client moves the email out of the inbox](../../1_features/uc-009-sort-incoming-email.md#another-client-moves-the-email-out-of-the-inbox-during-evaluation).

1. Enable **Dry run** and deliver an identified unread invoice. Let the provider answer no. Verify the text rule's proposed move appears in **Action history** and the invoice stays unread in the inbox.
2. Choose **Reprocess** with a new approval answer held. While that reply is pending, move the invoice to Personal/Keep as another client. Release the reply. Verify the earlier preview remains and the move for this pass is **Skipped**. The invoice stays unread in Personal/Keep.
3. Still in dry run, deliver a different unread invoice and let the provider answer no. Its proposed move appears in history and it stays unread in the inbox.
4. Turn off **Dry run**. Verify the new invoice moves to Work/Receipts and stays unread. The first invoice remains unread in Personal/Keep with its original history in [State 023](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md).
