# State 002 — Active connection to IMAP_PUSH (online), no rules

AIMAP has exactly one saved connection to [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push). Its status is **Connected** and it has no saved filtering rules.

## TC 002-01 — Stop the connection

**Use case** — [UC 150 — Start or stop an IMAP connection](../../1_features/uc-150-start-or-stop-imap-connection.md#business-rules).

1. From **Connections**, turn off the connection’s start/stop toggle. The entry stays in the overview and changes to **Not connected**.
2. Check that AIMAP has disconnected at the server and verify the destination, [State 003 — Manually stopped connection to IMAP_PUSH (online), no rules](../manually-stopped/state-003-manually-stopped-connection-to-imap-push-online-no-rules.md).

## TC 002-02 — Delete the active connection

**Use case** — [UC 120 — Delete an IMAP connection](../../1_features/uc-120-delete-imap-connection.md).

1. From **Connections**, choose **Delete** for the active connection. The confirmation dialog identifies it by display name and server address.
2. Confirm the deletion. The overview confirms it was deleted and shows [No saved connections](../no-connections/state-001-no-saved-connections.md).
3. Verify at the IMAP server that AIMAP has disconnected from the mailbox.

## TC 002-03 — Without rules, new mail stays unread in the inbox

**Use case** — [UC 009 — Sort incoming email](../../1_features/uc-009-sort-incoming-email.md#no-rule-matches).

1. While the connection is active, use the fixture to deliver a uniquely identifiable unread message to its inbox.
2. Verify the connection remains in [State 002 — Active connection to IMAP_PUSH (online), no rules](state-002-active-connection-to-imap-push-online-no-rules.md).
3. Inspect the delivered message through the fixture. It is still in the inbox and unread.

## TC 002-04 — Switching to a server without new-mail notifications leaves the connection inactive

**Use case** — [UC 130 — Edit an IMAP connection](../../1_features/uc-130-edit-imap-connection.md).

1. Open **Edit** for the connection. Keep its display name and replace its server settings with those of [IMAP_NO_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_no_push).
2. Select **Save**. The overview confirms the update. Verify that AIMAP disconnects from the original mailbox and that the saved connection reaches [State 004 — Inactive connection to IMAP_NO_PUSH (online)](../start-failed/state-004-inactive-connection-to-imap-no-push-online.md).

## TC 002-05 — Switching to an offline server leaves the connection inactive

**Use case** — [UC 130 — Edit an IMAP connection](../../1_features/uc-130-edit-imap-connection.md).

1. Open **Edit** for the connection. Keep its display name and enter settings for a second instance of [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push). Leave that server offline.
2. Select **Save**. The overview confirms the update. Verify that AIMAP disconnects from the original mailbox and that the saved connection reaches [State 005 — Inactive connection to IMAP_PUSH (offline)](../start-failed/state-005-inactive-connection-to-imap-push-offline.md).

## TC 002-06 — An active connection starts reconnecting when its server goes offline

**Use case** — [UC 150 — An active connection loses contact with its server](../../1_features/uc-150-start-or-stop-imap-connection.md#an-active-connection-loses-contact-with-its-server).

1. Take the server offline while AIMAP is connected, leaving its saved settings untouched.
2. Check the overview. The connection remains switched on and reaches [State 006 — Active connection to IMAP_PUSH (offline), no rules](../reconnecting/state-006-active-connection-to-imap-push-offline-no-rules.md).

## TC 002-07 — Testing draft credentials keeps the original connection active

**Use case** — [UC 140 — Test an IMAP connection](../../1_features/uc-140-test-imap-connection.md).

**Fixture** — A second online [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) at a different address, with its own username and password.

1. Open **Edit** for the active connection. In the draft, enter the second address, its username, and a wrong password. Select **Test connection**. The second server rejects the login and the editor reports failure with the reason when known.
2. Change only the draft password to the correct one and test again. The second server accepts the login and the editor reports success. The first fixture still has AIMAP watching its mailbox.
3. Return to **Connections** without saving. Reopen **Edit**. Verify that it shows the original server and username, and test with the password field left empty. The original fixture accepts the stored login. Return to [State 002](state-002-active-connection-to-imap-push-online-no-rules.md). [UC 130](../../1_features/uc-130-edit-imap-connection.md#business-rules)

## TC 002-08 — Adding a second mailbox leaves both connections active

**Use case** — [UC 100 — Add an IMAP server](../../1_features/uc-100-add-imap-server.md).

**Fixture** — A second online [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) at a different server address with a separate mailbox.

1. From **Connections**, add the second server under a different display name and select **Save**. The overview confirms the addition.
2. Check each overview entry against its own fixture and saved settings. The destination is [State 011 — Two active connections to IMAP_PUSH (online), no rules](../multiple-connections/state-011-two-active-connections-to-imap-push-online-no-rules.md). [UC 110](../../1_features/uc-110-view-imap-connections.md)

## TC 002-09 — A saved text rule keeps the selected folder’s full path

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md).

**Fixtures** — [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) has both Work/Receipts and Home/Receipts. Choose one field and comparison from the text examples in the destination state for each run.

1. From this connection’s **Filtering rules**, add a rule titled **File receipts**. Set its text condition, position 1, and continue after a match. Add a move action and type “Receipts”. Verify that both full paths are offered and select Work/Receipts.
2. Save. The service confirms the addition. Reopen the list and its only rule. Verify the saved field, comparison, value, action, full path and continue setting in [State 013 — Active connection to IMAP_PUSH (online), one text move rule](state-013-active-connection-to-imap-push-online-one-text-move-rule.md). [UC 210](../../1_features/uc-210-view-filtering-rules.md)

## TC 002-10 — Create a text rule that marks mail as read

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md).

1. Add **Read invoices**, matching subjects containing `invoice`. Select **Mark as read** and stop after a match.
2. Save and check the confirmation. Reopen the rule from the list and verify [State 014 — Active connection to IMAP_PUSH (online), one mark as read rule](state-014-active-connection-to-imap-push-online-one-mark-as-read-rule.md). [UC 210](../../1_features/uc-210-view-filtering-rules.md)

## TC 002-11 — Save both a folder move and a read action

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md).

**Fixture** — [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) provides Work/Receipts. Work is a hierarchy entry that cannot receive messages.

1. Add **File and read invoices**, matching subjects containing `invoice`. Type `Work` into **Destination folder**. Verify that Work/Receipts is offered as a destination and Work cannot be chosen. Choose Work/Receipts, select **Mark as read**, and stop after a match.
2. Save and reopen the rule. Verify both actions are present in [State 015 — Active connection to IMAP_PUSH (online), one move and mark as read rule](state-015-active-connection-to-imap-push-online-one-move-and-mark-as-read-rule.md). [UC 210](../../1_features/uc-210-view-filtering-rules.md)

## TC 002-12 — Save grouped and negated text conditions

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md).

1. Add **Read shop mail** with the nested conditions given in the destination state. Add **Mark as read** and choose stop after a match.
2. Save and reopen the details. Verify the outer **All**, inner **Any**, and the negation on the sender-name condition in [State 016 — Active connection to IMAP_PUSH (online), one grouped text rule](state-016-active-connection-to-imap-push-online-one-grouped-text-rule.md). [UC 210](../../1_features/uc-210-view-filtering-rules.md)

## TC 002-13 — Create a true-or-false AI rule

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md).

1. Add **File AI receipts** with the true-or-false question “Is this a receipt?” and actions to move to Work/Receipts and mark as read. Choose stop after a match. Leave the new minimum confidence field blank and verify saving is unavailable.
2. Set the minimum confidence to 80%, save and reopen the rule. Verify the question type, wording, threshold and both actions in [State 017 — Active connection to IMAP_PUSH (online), one true or false AI rule](state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md). [UC 210](../../1_features/uc-210-view-filtering-rules.md)

## TC 002-14 — Create a multiple-choice AI rule

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md).

1. Add **Read AI receipts**. Ask “Which category fits?” with choices Receipt and Other. Select Receipt at a minimum confidence of 80%. Add **Mark as read** and choose stop after a match.
2. Save and reopen the details. Verify the choices, selected option, threshold and action in [State 018 — Active connection to IMAP_PUSH (online), one multiple choice AI rule](state-018-active-connection-to-imap-push-online-one-multiple-choice-ai-rule.md). [UC 210](../../1_features/uc-210-view-filtering-rules.md)

## TC 002-15 — Save a rule combining text and two AI questions

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md).

1. Add **Read checked invoices** using the three conditions given in the destination state. Require all three, add **Mark as read**, and choose stop after a match.
2. Save and reopen the rule. Verify its text condition, both questions, negation and threshold in [State 019 — Active connection to IMAP_PUSH (online), one mixed rule](state-019-active-connection-to-imap-push-online-one-mixed-rule.md). [UC 210](../../1_features/uc-210-view-filtering-rules.md)

## TC 002-16 — Correct an invalid rule before saving

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md#the-rule-is-incomplete-or-invalid).

**Input variants** — Start with a missing title, no condition, no action, or an invalid regular expression (`[`). Leave the other inputs valid.

1. Open **Add rule** and enter the selected draft. Verify that the editor identifies what needs correction and saving is unavailable.
2. Correct the draft to **Read invoices** with subject containing `invoice`, **Mark as read**, and stop after a match. Save. The list confirms one saved rule and reaches [State 014 — Active connection to IMAP_PUSH (online), one mark as read rule](state-014-active-connection-to-imap-push-online-one-mark-as-read-rule.md).

## TC 002-17 — Browser Back discards an unsaved rule

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md).

1. Open **Add rule** and enter a valid **Read invoices** rule for subject contains `invoice`. Choose **Mark as read**. Once saving is available, use browser Back.
2. Reopen this connection's rules. The list still shows **No saved rules**. Verify [State 002 — Active connection to IMAP_PUSH (online), no rules](state-002-active-connection-to-imap-push-online-no-rules.md).

## TC 002-18 — An incomplete AI condition blocks saving until corrected

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md#the-rule-is-incomplete-or-invalid).

**Input variants** — Leave the multiple-choice question blank, leave its answer options empty, omit the option to check, or leave the minimum confidence unset. For the last variant, verify the new condition starts with the confidence field empty. Supply the other settings wherever they can be entered.

1. Add **Read AI receipts**, with **Mark as read** and stop after a match. Enter the selected incomplete condition. Verify the editor identifies the missing information and prevents saving.
2. Complete the question “Which category fits?” with the options Receipt and Other, select Receipt and set its minimum confidence to 80%. Save, reopen and verify [State 018 — Active connection to IMAP_PUSH (online), one multiple choice AI rule](state-018-active-connection-to-imap-push-online-one-multiple-choice-ai-rule.md).

## TC 002-19 — Check a regular expression before saving it

**Use case** — [UC 200](../../1_features/uc-200-create-filtering-rule.md#the-rule-is-incomplete-or-invalid).

1. Draft **File receipts** at position 1, matching **Subject** with the regular expression `^bill[0-9]+@shop[.]test$`. Choose Work/Receipts as the move destination and continue after a match. Verify that saving is available.
2. Replace the pattern with `(?=bill)`. Saving becomes unavailable as soon as the value changes and stays unavailable. The editor identifies the invalid pattern before the user attempts to save.
3. Replace the pattern with `^+bill[0-9]+@shop[.]test$` and keep the other settings. Saving stays unavailable while the editor checks the correction, then becomes available and the error clears. Save and verify confirmation. Reopen the details and verify the revised pattern in [State 013 — Active connection to IMAP_PUSH (online), one text move rule](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).

## TC 002-20 — Choose and move mail to an international folder path

**Use case** — [UC 200 — Move to folder](../../1_features/uc-200-create-filtering-rule.md#actions) · [UC 009 — Sort incoming email](../../1_features/uc-009-sort-incoming-email.md).

**Fixture** — [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) serves both folder paths over STARTTLS in the indicated IMAP revision. In the IMAP4rev2 variant, the server lists the leaves with `\HasNoChildren` and their hierarchy-only parents with `\Noselect`.

**Input variants**

| IMAP revision | Folders | Search text | Selected path |
| --- | --- | --- | --- |
| IMAP4rev1, Unicode | `Home/台北`, `Work/台北` | `台北` | `Work/台北` |
| IMAP4rev1, three-character Unicode name | `Home/東京駅`, `Work/東京駅` | `東京駅` | `Work/東京駅` |
| IMAP4rev1, literal ampersand | `Home/R&D`, `Work/R&D` | `R&D` | `Work/R&D` |
| IMAP4rev2 | `Home/R&-D/台北`, `Work/R&-D/台北` | `R&-D` | `Work/R&-D/台北` |

1. Edit the saved connection to use the fixture settings for the selected variant. Save and verify the connection is **Connected** to the fixture.
2. Add **File and read invoices** with a subject containing `invoice`, a move action, **Mark as read**, and stop after a match. Type the search text for the destination. Verify both full paths appear with their original characters. In the IMAP4rev2 variant, verify that `Home/R&-D` and `Work/R&-D` are absent from the options even though both match the search. Choose the selected path.
3. Save and verify the confirmation. Reopen the rule and check the selected full path and the read action.
4. Deliver an identified unread invoice to the inbox. Verify that its only copy is read in the selected folder.
5. Delete the test rule and verify [State 002](state-002-active-connection-to-imap-push-online-no-rules.md).

## TC 002-21 — Enforce a new rule on mail previewed before any rules existed

**Use case** — [UC 170](../../1_features/uc-170-preview-connection-sorting.md) · [UC 150 — Mail already in the inbox](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox).

1. Turn on **Dry run** and stop the connection. Deliver an identified unread invoice with a fresh subject while the connection is **Not connected**. Start the connection and verify it shows **Connected** with **Dry run** on.
2. Add **File receipts** to move mail with `invoice` in the subject to Work/Receipts and continue after a match. Leave **Apply to previously processed mail still in the inbox** unchecked. After the save is confirmed, the invoice remains unread in the inbox and has no action entries.
3. Turn off **Dry run** without delivering another message. Verify that same invoice is moved to Work/Receipts unread and its sole history entry shows the move performed by AIMAP. Verify [State 013](state-013-active-connection-to-imap-push-online-one-text-move-rule.md).
