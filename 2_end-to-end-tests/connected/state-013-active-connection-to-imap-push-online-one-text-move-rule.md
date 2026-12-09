# State 013 — Active connection to IMAP_PUSH (online), one text move rule

One connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is **Connected**. Its only saved rule is **File receipts**, position 1, with one positive text condition, a move to Work/Receipts and continue after a match. Reopen the rule to check the field, comparison and value chosen by the incoming case.

**Text examples** — On creation, use each comparison with each field (sender name, sender address, subject). The example strings can be used verbatim in any of the three fields. The `+` in the **Starts with** example is literal text.

| Comparison | Rule value | Matching field | Nonmatching field |
| --- | --- | --- | --- |
| Contains | `invoice` | `myinvoice@shop.test` | `myorder@shop.test` |
| Starts with | `+bill` | `+bill.a@shop.test` | `a+bill@shop.test` |
| Ends with | `@work.test` | `a@work.test` | `a@work.test.example` |
| Matches regex | `^bill[0-9]+@shop[.]test$` | `bill12@shop.test` | `billxy@shop.test` |

## TC 013-01 — Move only mail matching the selected text field

**Use cases** — [UC 009](../../1_features/uc-009-sort-incoming-email.md) · [UC 200 — Conditions](../../1_features/uc-200-create-filtering-rule.md#conditions).

1. Deliver an unread message with the nonmatching value in the selected field and the matching value in the other two fields. For a literal comparison, also deliver a message with the matching value in uppercase in the selected field.
2. Deliver an unread message with the matching value only in the selected field. Without a frontend action, verify that this message moves to Work/Receipts unread and the earlier messages stay unread in the inbox. The rule remains in [State 013](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).

## TC 013-02 — A move rule leaves matching mail delivered outside the inbox untouched

**Use case** — [UC 009](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver an identified matching unread message directly to Home/Receipts. Deliver a different matching message to the inbox on the same account.
2. The inbox message moves to Work/Receipts. The first message stays unread in Home/Receipts. Verify [State 013 — Active connection to IMAP_PUSH (online), one text move rule](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).

## TC 013-03 — Canceling deletion keeps the saved rule

**Use case** — [UC 230](../../1_features/uc-230-delete-filtering-rule.md#the-user-cancels).

1. Open **Filtering rules** and choose **Delete rule** for **File receipts**. Verify the confirmation dialog names that rule.
2. Choose **Cancel** and reopen the list. Verify **File receipts** is still the only rule and its details match the saved settings in [State 013](state-013-active-connection-to-imap-push-online-one-text-move-rule.md). [UC 210](../../1_features/uc-210-view-filtering-rules.md)

## TC 013-04 — Delete the last rule

**Use case** — [UC 230](../../1_features/uc-230-delete-filtering-rule.md).

1. Open **Delete rule** for **File receipts** and confirm. The rules view confirms deletion and shows **No saved rules**. [UC 210](../../1_features/uc-210-view-filtering-rules.md#the-connection-has-no-rules)
2. Leave and reopen the rule list. Verify it is still empty for the connected mailbox in [State 002 — Active connection to IMAP_PUSH (online), no rules](state-002-active-connection-to-imap-push-online-no-rules.md).

## TC 013-05 — Add a second continuing move rule

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md).

**Starting condition** — File receipts uses subject contains `invoice`. The fixture also provides Work/Review.

1. Add **Review invoices** with the same subject condition and a move to Work/Review. Select position 2 and continue after a match. Save.
2. Reopen the list and verify the titles and order in [State 020 — Active connection to IMAP_PUSH (online), receipts rule before review rule](state-020-active-connection-to-imap-push-online-receipts-rule-before-review-rule.md). [UC 210](../../1_features/uc-210-view-filtering-rules.md)

## TC 013-06 — Add an AI decision after a matching text rule

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md).

**Starting condition** — File receipts uses subject contains `invoice`.

1. At position 2 add **Read approved mail**, asking “Is this approved?” as a true-or-false question. Give it the **Mark as read** action and stop after a match.
2. Save, reopen the list and verify [State 023 — Active connection to IMAP_PUSH (online), text move rule before AI read rule](state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md).

## TC 013-07 — A connection with a saved rule starts reconnecting after an outage

**Use case** — [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#an-active-connection-loses-contact-with-its-server).

1. Take the IMAP endpoint offline while AIMAP is watching. Leave the mailbox and settings intact.
2. The toggle stays on and the overview reports reconnection in progress. Verify [State 036 — Active connection to IMAP_PUSH (offline), one text move rule](../reconnecting/state-036-active-connection-to-imap-push-offline-one-text-move-rule.md).

## TC 013-08 — Insert a new rule ahead of an existing one

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md).

**Starting condition** — File receipts uses subject contains `invoice`.

1. Add **Review invoices**, matching the same condition, with a move to Work/Review and continue after a match. Choose position 1 and save.
2. Reopen the list. Verify the new title appears before **File receipts** in [State 021 — Active connection to IMAP_PUSH (online), review rule before receipts rule](state-021-active-connection-to-imap-push-online-review-rule-before-receipts-rule.md). [UC 210](../../1_features/uc-210-view-filtering-rules.md)

## TC 013-09 — Sort a burst of 1,000 emails and the next arrival

**Use case** — [UC 009 — Sort incoming email](../../1_features/uc-009-sort-incoming-email.md).

1. Prepare 1,000 uniquely identified unread messages that match the saved rule. While AIMAP is connected, deliver them to the inbox in one fixture batch, without waiting for AIMAP between deliveries.
2. Check all 1,000 identities. Each message appears once in Work/Receipts, still unread and absent from the inbox.
3. Only then deliver one new matching unread message. Verify it also moves to Work/Receipts and stays unread. The destination is [State 013](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).

## TC 013-10 — Sort a 100 MiB email and the next ordinary arrival

**Use case** — [UC 009 — Sort incoming email](../../1_features/uc-009-sort-incoming-email.md).

1. Deliver one identified, unread, matching message to the inbox. Its full encoded size, including headers and body, is 100 MiB (104,857,600 bytes).
2. Verify that the identified message appears once in Work/Receipts at its original size, still unread and absent from the inbox.
3. Deliver a fresh, matching unread message with a short text body. Verify it also moves to Work/Receipts and stays unread. The destination is [State 013](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).

## TC 013-11 — A single rule cannot be reordered

**Use case** — [UC 240 — Reordering rules](../../1_features/uc-240-reorder-filtering-rules.md#business-rules).

1. Open **Filtering rules**. Verify the view identifies the connection by name and lists only **File receipts**. [UC 210](../../1_features/uc-210-view-filtering-rules.md)
2. Verify that **Move up** and **Move down** are both disabled for that rule. The destination is [State 013](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).

## TC 013-12 — A failed Stop leaves the connection active

**Use case** — [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#an-active-connection-cannot-be-stopped).

**Fixture** — [STORAGE_FAULTS](../../8_tooling/e2e/fixtures/storage/spec.md#storage_faults).

**Required next case**: TC 013-01

1. Arrange for the fixture to reject saving a Stop for the active connection. Choose **Stop** and verify the overview reports that this connection could not be stopped while the fault is in place.
2. After the fixture removes the fault, reopen the overview. The original connection still shows **Connected** with its switch on and its saved rule intact, in [State 013](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).

## TC 013-13 — A refused flag check skips the intended move

**Use case** — [UC 160](../../1_features/uc-160-view-connection-action-history.md#business-rules).

**Starting condition** — Use the rule that matches an `invoice` in the subject.

1. Arrange for the fixture to refuse a flag-only request for an unread invoice with a fresh subject. Deliver the invoice and observe the refusal. Verify the invoice remains unread in the inbox.
2. Deliver a later invoice and verify AIMAP files it. Open the history. The first invoice has one move to Work/Receipts by **File receipts**, marked **Skipped** with a reason describing the mailbox check failure. Verify [State 013](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).

## TC 013-14 — Acknowledging a move does not prove AIMAP moved the message

**Use case** — [UC 160](../../1_features/uc-160-view-connection-action-history.md#business-rules).

**Starting condition** — Use the rule that matches an `invoice` in the subject.

1. Deliver two unread invoices with different fresh subjects. For each one, arrange for another client to move it just as AIMAP submits its move. Have the other client move the first to Work/Receipts and the second to Personal/Keep. Verify both remain unread in the folders chosen by the other client.
2. Open the history. Verify each invoice shows exactly one move to Work/Receipts by **File receipts**. The first shows **Already done**. The second shows **Failed** because the move could not be confirmed. Verify [State 013](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).
