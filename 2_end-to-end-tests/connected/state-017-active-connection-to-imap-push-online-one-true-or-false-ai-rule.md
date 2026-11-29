# State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule

The connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is **Connected**. Its only saved rule, **File AI receipts**, asks “Is this a receipt?” with a minimum confidence of 80% for yes, moves matches to Work/Receipts, marks them as read, and stops after a match. [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) controls the decisions.

## TC 017-01 — Yes confidence at or above the minimum moves and marks mail read

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver four identified unread inbox messages. Give the first three yes confidences of 79%, 80% and 81%, and answer no with certainty for the fourth.
2. The messages at 80% and 81% each appear once in Work/Receipts, read. The other two stay unread in the inbox. A move does not start a new decision for the same arrival. Verify [State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 017-02 — The message stays unread in the inbox while the AI answer is pending

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Arrange for [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) to hold its reply for one identified message. Deliver that unread message to the inbox.
2. When the provider receives the question, record the elapsed time since delivery and keep its reply on hold. The message is still unread in the inbox. Verify [State 024 — Active connection to IMAP_PUSH (online), AI decision pending](state-024-active-connection-to-imap-push-online-ai-decision-pending.md). [UC 009 timing](../../1_features/uc-009-sort-incoming-email.md#timing)

## TC 017-03 — Negate a saved true-or-false AI condition

**Use case** — [UC 220](../../1_features/uc-220-edit-filtering-rule.md).

1. Edit **File AI receipts**. Negate its receipt question, leaving both actions in place. Save.
2. Reopen the details. Verify the negation applies to that question and the move and read actions are still present. Verify [State 041 — Active connection to IMAP_PUSH (online), one negated true or false AI rule](state-041-active-connection-to-imap-push-online-one-negated-true-or-false-ai-rule.md).

## TC 017-04 — Saving a rule during inbox catch-up includes the waiting invoice

**Use case** — [UC 150 — Mail already in the inbox](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox) · [UC 220 — Edit a rule](../../1_features/uc-220-edit-filtering-rule.md).

1. Stop the connection. Deliver an unread invoice while it is stopped. Start the connection and hold the receipt decision for that invoice when the provider receives the question.
2. Edit **File AI receipts**, lower the minimum confidence to 60%, select **Apply to previously processed mail still in the inbox**, and save. While the decision is held, verify that the editor shows the pending save and no save confirmation. Open the saved rule in a separate browser tab and verify its minimum confidence is still 80%. The invoice remains unread in the inbox.
3. Release the original reply as false. Have the provider give a 70% yes confidence when the saved rule asks about the invoice again. Verify the save confirmation and exactly two decisions for this invoice. Its only copy is now read in Work/Receipts. Reopen the saved rule and verify its minimum confidence is 60%.
4. Restore the minimum confidence to 80% with the option to apply it to existing mail unchecked. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 017-05 — An edit waiting for inbox catch-up completes after automatic reconnection

**Use case** — [UC 150 — Mail already in the inbox](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox) · [UC 220 — Edit a rule](../../1_features/uc-220-edit-filtering-rule.md).

1. Stop the connection and verify **Not connected**. Deliver an identified unread invoice while it is stopped. Start the connection and have the provider hold the receipt decision for that invoice. Verify **Connected** and that the provider is waiting to answer.
2. Edit **File AI receipts**, lower the minimum confidence to 60%, and save with the option to apply it to existing mail unchecked. Verify the pending save notice while the provider is still holding its reply.
3. Take the mailbox server offline. In a separate tab, verify **Reconnecting**. Arrange a 70% yes confidence for any further receipt questions about the waiting invoice. Bring the server online.
4. Release the held reply with the same 70% yes confidence if the request is still open. Verify **Connected** in the second tab. Verify that the original tab confirms the edit without another save and the waiting invoice is still unread in the inbox. Reopen the rule and verify the minimum confidence is 60%.
5. Deliver a new unread invoice and have the provider answer with a 70% yes confidence. Verify that it moves to Work/Receipts and is read while the waiting invoice remains unread in the inbox.
6. Restore the minimum confidence to 80% with the option to apply it to existing mail unchecked. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 017-06 — A new edit saves after a stop interrupts catch-up

**Use case** — [UC 220 — Edit a rule](../../1_features/uc-220-edit-filtering-rule.md) · [UC 150 — Start or stop an IMAP connection](../../1_features/uc-150-start-or-stop-imap-connection.md).

1. Stop the connection and deliver an identified unread invoice. Start the connection and have the provider hold the reply for the waiting invoice. Verify **Connected** and that the provider is waiting to answer.
2. Stop the connection during catch-up. Verify **Not connected** and that the invoice is still unread in the inbox.
3. While stopped, edit **File AI receipts** and lower the minimum confidence to 60%. Save with **Apply to previously processed mail still in the inbox** unchecked. Verify the edit confirmation, the saved 60% minimum, and that the connection remains **Not connected** with the invoice still unread in its inbox.
4. Have the provider answer with 70% yes confidence and start the connection. Verify **Connected** and that the waiting invoice moves to Work/Receipts and is read.
5. Restore the minimum confidence to 80% with the option to apply it to existing mail unchecked. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 017-07 — A receipt can be recognized by its subject or sender

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md). [AI email content](../../4_technical-tweaks/ai-decision-service.md).

1. Deliver two identified unread messages with no receipt evidence in their bodies. Put “Payment receipt for order NW-902” only in the first message's subject. Put “Northwind Receipt Service” only in the second message's sender display name and give it a generic subject. Arrange for the provider to answer yes for each message when it receives that message's evidence.
2. Verify that both messages move to Work/Receipts and become read. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 017-08 — Use the body of a 100 MiB email to sort it and handle the next arrival

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md). [AI email content](../../4_technical-tweaks/ai-decision-service.md).

1. Deliver an identified unread email whose complete encoded size is 100 MiB (104,857,600 bytes), including a short readable message and a large CSV attachment. Give it the subject “Document delivery” and put “Payment received for order NW-903” only in its readable body. Arrange a yes answer when the provider receives that evidence for this message's receipt question.
2. Verify that the provider receives the receipt question for this message and returns the scripted answer. Verify that the sole copy is read in Work/Receipts and still measures 100 MiB.
3. Deliver an identified ordinary-size unread follow-up. Give it separate receipt evidence in its body and arrange a yes answer for it. Verify a successful receipt decision for the follow-up and that its sole copy is read in Work/Receipts. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 017-09 — Skip mail marked for deletion and sort the next arrival

**Use case** — [UC 009 — The email is marked for deletion](../../1_features/uc-009-sort-incoming-email.md#the-email-is-marked-for-deletion).

1. Deliver two identified unread messages together in order. Deliver the first with the reversible IMAP `\Deleted` flag set. Arrange a yes answer for either message.
2. Verify that the later message is read in Work/Receipts. The flagged message is still present once in the inbox, unread and marked for deletion, and the provider received no question about it. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 017-10 — Clearing the deletion flag retries only mail the connection has yet to process

**Use case** — [UC 009 — The email is marked for deletion](../../1_features/uc-009-sort-incoming-email.md#the-email-is-marked-for-deletion).

1. Deliver three identified unread messages together in order. Arrange no answers for the first and third. Arrange a yes answer for the second and deliver it marked for deletion. Verify that the provider answers the third message's question, the first stays unread in the inbox after its decision, and the second stays unread and marked in the inbox with no provider request.
2. Mark the first message for deletion and verify the flag is set. Arrange a yes answer if asked again. With the connection still active, clear the first message's deletion flag, then the second's. Verify that the second now receives exactly one question and is read in Work/Receipts, with no other mail delivered to trigger sorting. The first remains unread in the inbox with the flag cleared, and the provider received only its original question. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).

## TC 017-11 — Preview a matching arrival without changing the inbox

**Use case** — [UC 170](../../1_features/uc-170-preview-connection-sorting.md) · [UC 160](../../1_features/uc-160-view-connection-action-history.md).

1. Verify **Dry run** is off and **Reprocess** is unavailable on the connection. Turn on **Dry run** and reload the overview. Verify the switch is still on, **Reprocess** is available, and the connection shows **Connected** without another Start.
2. Deliver two identified unread messages with fresh, distinct subjects in order. Arrange no for the first message's AI answer and yes for the second. Verify the provider answers once for each.
3. Open **Action history**. Verify there are no entries for the first message and that the second has exactly two entries for **File AI receipts**, one for **Move to Work/Receipts** and one for **Mark as read**. Both show **Dry run** and **Would perform**. Verify each message still has one unread copy in the inbox and none in Work/Receipts. The destination is [State 044](state-044-active-connection-to-imap-push-online-with-one-ai-rule-and-dry-run-previews.md).

## TC 017-12 — Turning dry run off requires a fresh answer for an evaluation in progress

**Use case** — [UC 170](../../1_features/uc-170-preview-connection-sorting.md#business-rules).

1. Turn on **Dry run**. Deliver an identified unread message with a fresh subject and have the provider hold its reply after receiving the receipt question. Verify the message remains unread in the inbox.
2. Arrange a no answer for the next question about this message. Turn off **Dry run** while the first reply is held. Release the first reply as yes if it is still open. Verify **Dry run** is off and the provider answers a fresh question for the message.
3. Deliver a new identified unread message and arrange a yes answer. Verify it is read in Work/Receipts. The original message remains unread in the inbox, and no history entry claims AIMAP performed an action on it. Verify [State 017](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md).
