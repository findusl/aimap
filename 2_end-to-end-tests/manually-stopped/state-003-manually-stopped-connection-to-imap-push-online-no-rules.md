# State 003 — Manually stopped connection to IMAP_PUSH (online), no rules

- The connections overview lists exactly one saved connection with its currently saved display name and server address. Its start/stop toggle is off and its status is **Not connected**. [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#business-rules)
- The connection’s **Filtering rules** view shows **No saved rules**. [UC 210](../../1_features/uc-210-view-filtering-rules.md#the-connection-has-no-rules)
- [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) is available and has no AIMAP session watching the saved mailbox.

## TC 003-01 — Start the stopped connection

**Use case** — [UC 150 — Start or stop an IMAP connection](../../1_features/uc-150-start-or-stop-imap-connection.md#business-rules).

1. From **Connections**, turn on the saved connection’s start/stop toggle.
2. Verify the entry shows **Connected** and the saved IMAP_PUSH instance sees AIMAP watching its inbox. The destination is [State 002 — Active connection to IMAP_PUSH (online), no rules](../connected/state-002-active-connection-to-imap-push-online-no-rules.md).

## TC 003-02 — New mail stays unread in the inbox while the connection is stopped

**Use case** — [UC 150 — Stop a connection](../../1_features/uc-150-start-or-stop-imap-connection.md#business-rules).

1. Deliver two distinguishable unread messages to the fixture inbox. Record their identities.
2. Verify that the connection stays stopped and both messages stay unread in the inbox. The destination is [State 009 — Manually stopped connection to IMAP_PUSH (online), no rules, two unread messages waiting](state-009-manually-stopped-connection-to-imap-push-online-no-rules-two-unread-messages-waiting.md).

## TC 003-03 — Changing the saved server keeps a manually stopped connection off

**Use case** — [UC 130 — Edit an IMAP connection](../../1_features/uc-130-edit-imap-connection.md#business-rules).

**Fixture** — Two online instances of [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) at distinct addresses. The saved connection uses login and has a stored password.

**Input variants** — Keep the stored password when the second server accepts it. Enter a replacement when the second server requires a different password and rejects the original.

1. Open **Edit**. Verify the original settings are shown, a stored password is indicated, and the replacement field is empty.
2. Enter the second server's settings. For the keep variant, leave the password field empty. For the replacement variant, enter the second server's password. Select **Save**.
3. The overview confirms the update, shows the new address on the same entry, and keeps its toggle off. Neither server has an active AIMAP session. The destination is [State 003 — Manually stopped connection to IMAP_PUSH (online), no rules](state-003-manually-stopped-connection-to-imap-push-online-no-rules.md), now with the second mailbox as the saved endpoint.

## TC 003-04 — Test the saved login while the connection stays stopped

**Use case** — [UC 140 — Test an IMAP connection](../../1_features/uc-140-test-imap-connection.md).

**Starting condition** — The saved connection uses login. The saved endpoint accepts only its configured credentials.

1. Reopen **Edit** and check that the expected server and username are saved. The editor indicates a stored password and the replacement field is empty. [UC 130](../../1_features/uc-130-edit-imap-connection.md#business-rules)
2. Select **Test connection** without entering a password. The saved endpoint accepts the login and the editor reports success.
3. Return to **Connections**. The toggle is still off and the destination is [State 003](state-003-manually-stopped-connection-to-imap-push-online-no-rules.md).

## TC 003-05 — Mail marked for deletion during catch-up can be sorted after restoration

**Use case** — [UC 009 — The email is marked for deletion](../../1_features/uc-009-sort-incoming-email.md#the-email-is-marked-for-deletion). [UC 150 — Mail already in the inbox](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox) · [UC 200 — Apply to existing inbox mail on save](../../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save).

1. Deliver two identified unread invoices to the inbox while the connection is stopped. Deliver the first with the reversible IMAP `\Deleted` flag set. Start the connection and verify **Connected**.
2. Save a rule that marks invoices as read and select **Apply to previously processed mail still in the inbox**. Verify that the second invoice becomes read and the first stays unread and marked for deletion.
3. Clear the first invoice's deletion flag without restarting the connection or delivering any more mail. Verify that the invoice becomes read in the inbox and the connection reaches [State 014 — Active connection to IMAP_PUSH (online), one mark-as-read rule](../connected/state-014-active-connection-to-imap-push-online-one-mark-as-read-rule.md).
