# State 001 — No saved connections

The connections overview shows its empty-state message and lists no connections. [UC 110](../../1_features/uc-110-view-imap-connections.md#the-user-has-no-saved-connections)

## TC 001-01 — Saving a valid connection starts it automatically

**Use case** — [UC 100 — Add an IMAP server](../../1_features/uc-100-add-imap-server.md).

**Fixture** — [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push).

1. Open **Add connection**, enter `Personal mail` as the display name and use the fixture’s mailbox settings. **Save** becomes available.
2. **Optional** — Select **Test connection**. The editor reports success. [UC 140](../../1_features/uc-140-test-imap-connection.md)
3. Select **Save**. The overview confirms the addition. Verify its only entry shows `Personal mail`, the fixture’s server address, the toggle on, and **Connected**. [UC 110](../../1_features/uc-110-view-imap-connections.md)
4. Verify the fixture sees AIMAP watching its inbox without a separate start action. Open the connection’s **Filtering rules** and verify **No saved rules**. The destination is [State 002](../connected/state-002-active-connection-to-imap-push-online-no-rules.md). [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#business-rules) · [UC 210](../../1_features/uc-210-view-filtering-rules.md#the-connection-has-no-rules)

## TC 001-02 — Saving a server without new-mail notifications leaves the connection inactive

**Use case** — [UC 100 — Add an IMAP server](../../1_features/uc-100-add-imap-server.md#business-rules).

**Fixture** — [IMAP_NO_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_no_push).

1. Open **Add connection** and enter a display name and the fixture settings. **Save** becomes available.
2. **Optional** — Select **Test connection**. The editor shows the new-mail notification error specified in [UC 140](../../1_features/uc-140-test-imap-connection.md#the-test-fails).
3. Select **Save** with the settings unchanged. The overview confirms the addition and reaches [State 004 — Inactive connection to IMAP_NO_PUSH (online)](../start-failed/state-004-inactive-connection-to-imap-no-push-online.md) after the automatic start fails. [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#the-connection-cannot-start)

## TC 001-03 — Saving offline IMAP_PUSH leaves the connection inactive

**Use case** — [UC 100 — Add an IMAP server](../../1_features/uc-100-add-imap-server.md#business-rules).

**Fixture** — [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push), offline.

1. Open **Add connection** and enter a display name and the fixture settings. **Save** becomes available.
2. **Optional** — Select **Test connection**. The editor reports that the connection attempt failed and gives the reason when known. [UC 140](../../1_features/uc-140-test-imap-connection.md#the-test-fails)
3. Select **Save** with the settings unchanged. The overview confirms the addition and reaches [State 005 — Inactive connection to IMAP_PUSH (offline)](../start-failed/state-005-inactive-connection-to-imap-push-offline.md) after the automatic start fails. [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#the-connection-cannot-start)

## TC 001-04 — Browser Back discards an unsaved connection

**Use case** — [UC 100 — Leave before saving](../../1_features/uc-100-add-imap-server.md#leave-before-saving).

**Fixture** — [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push), listening on IPv6. Enter its bare IPv6 address in the connection editor.

1. Open **Add connection** and enter a display name and the mailbox settings. **Save** becomes available.
2. **Optional** — Select **Test connection**. The editor reports success. [UC 140](../../1_features/uc-140-test-imap-connection.md)
3. Use the browser’s **Back** button. The overview returns to [No saved connections](state-001-no-saved-connections.md).
4. Reload the overview. It still shows the empty state. [UC 110](../../1_features/uc-110-view-imap-connections.md#the-user-has-no-saved-connections)

## TC 001-05 — Incomplete connection details prevent saving and testing

**Use case** — [UC 100 — Add an IMAP server](../../1_features/uc-100-add-imap-server.md#business-rules).

**Input variants** — Clear one of the following fields per run. Keep every other required field valid.

- Display name
- Server address
- Port (clear the default value)
- Username with **Use login** selected
- Password with **Use login** selected

1. Open **Add connection**. Before entering any details, check that both **Save** and **Test connection** are unavailable.
2. Enter a complete set of valid values, selecting **Use login** for the credential variants. Both actions become available.
3. Clear the field for this variant. The editor identifies the missing input, and both **Save** and **Test connection** become unavailable.
4. Restore that field's valid value. Its error clears and both actions become available again.
5. Use the browser’s **Back** button. The overview returns to [No saved connections](state-001-no-saved-connections.md).

## TC 001-06 — Saving offline IMAP_NO_PUSH leaves the connection inactive

**Use case** — [UC 100 — Add an IMAP server](../../1_features/uc-100-add-imap-server.md#business-rules).

**Fixture** — [IMAP_NO_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_no_push), offline.

1. Open **Add connection** and enter a display name and the fixture settings. **Save** becomes available.
2. **Optional** — Select **Test connection**. The editor reports a connection failure and gives the reason when known. [UC 140](../../1_features/uc-140-test-imap-connection.md#the-test-fails)
3. Select **Save**. The overview confirms the addition and reaches [State 007 — Inactive connection to IMAP_NO_PUSH (offline)](../start-failed/state-007-inactive-connection-to-imap-no-push-offline.md) after the automatic start fails. [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#the-connection-cannot-start)

## TC 001-07 — First start without rules leaves existing inbox mail unread

**Use case** — [UC 150 — Mail already in the inbox](../../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox).

**Fixture** — [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push), online. Before opening **Add connection**, place two distinguishable unread messages in its inbox and record their identities.

1. Add the connection using the fixture settings and select **Save**. The overview confirms the addition and shows **Connected** after the automatic start. [UC 100](../../1_features/uc-100-add-imap-server.md)
2. Inspect both original messages through the fixture. Verify [State 008 — Active connection to IMAP_PUSH (online), no rules, two unread messages present at activation](../connected/state-008-active-connection-to-imap-push-online-no-rules-two-unread-messages-present-at-activation.md).

## TC 001-08 — Correcting an invalid name or port enables saving and testing

**Use case** — [UC 100 — Add an IMAP server](../../1_features/uc-100-add-imap-server.md#business-rules).

**Input variants** — Use a whitespace-only display name and correct it to a non-blank name, use port 0 and correct it to 1, or use port 65536 and correct it to 65535.

1. Open **Add connection** with otherwise valid input. Enter the invalid value for this run. The field is identified as invalid and both **Test connection** and **Save** are unavailable.
2. Correct just that value. The field error clears and both actions become available.
3. Use browser **Back**. The destination is [State 001 — No saved connections](state-001-no-saved-connections.md).

## TC 001-09 — The suggested port follows the security setting and can be overridden

**Use case** — [UC 100 — Add an IMAP server](../../1_features/uc-100-add-imap-server.md#business-rules).

**Input variants** — Keep the initial **Implicit TLS** choice, select **STARTTLS**, or select **Unencrypted**.

1. Open **Add connection**. Verify the initial security choice is **Implicit TLS**. Set the security choice for this run before editing the port. The default port is 993 for implicit TLS and 143 for either other choice.
2. Complete the remaining required inputs and enter 1993 as a custom port. Verify the editor keeps 1993 and makes **Save** and **Test connection** available.
3. Use browser **Back** to return to [State 001 — No saved connections](state-001-no-saved-connections.md).

## TC 001-10 — Credentials are required only when login is enabled

**Use case** — [UC 100 — Add an IMAP server](../../1_features/uc-100-add-imap-server.md#business-rules).

**Fixture** — [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push), offline.

1. Open **Add connection**, turn **Use login** off and complete the other required settings using the fixture's address, port and connection security. The editor requires no username or password and makes **Save** and **Test connection** available.
2. Turn **Use login** on. Leave both credentials empty. Both actions become unavailable. Turn it off again and verify that both actions become available.
3. Select **Test connection** with **Use login** off. Verify that the editor reports the server could not be reached. [UC 140](../../1_features/uc-140-test-imap-connection.md#the-test-fails)
4. Use browser **Back** to return to [State 001 — No saved connections](state-001-no-saved-connections.md).

## TC 001-11 — Testing and saving a TLS connection authenticates over TLS

**Use case** — [UC 100 — Add an IMAP server](../../1_features/uc-100-add-imap-server.md) and [UC 140 — Test an IMAP connection](../../1_features/uc-140-test-imap-connection.md#business-rules).

**Fixture** — [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#connection-security), with a certificate that the service trusts for its address.

**Input variants** — Implicit TLS, STARTTLS, or STARTTLS with only SASL PLAIN available for password authentication. Use the fixture’s assigned port and credentials for each variant. Run the SASL PLAIN variant with and without the optional step.

1. Open **Add connection** and enter the fixture settings.
2. **Optional** — With the SASL PLAIN fixture, change the password to an incorrect value and select **Test connection**. The editor reports that the credentials could not authenticate. Verify at the fixture that the login failed after the STARTTLS upgrade and handshake, and that the test produced no authenticated session. Restore only the password in the same draft. [UC 140](../../1_features/uc-140-test-imap-connection.md#the-test-fails)
3. Select **Test connection** with the correct credentials. The editor reports success. Verify at the fixture that this test establishes TLS before it sends a successful login. For STARTTLS, the upgrade request precedes the handshake on that same connection.
4. Save the connection without changing the settings. The overview confirms the addition and shows the only entry with the saved name and address, the toggle on and **Connected**. Verify that the fixture sees a new session watching the inbox, with the same TLS and login sequence. Across the tests and automatic start, every login attempt uses TLS. [UC 150](../../1_features/uc-150-start-or-stop-imap-connection.md#business-rules)
5. Open the connection’s **Filtering rules** and verify **No saved rules**. The destination is [State 002](../connected/state-002-active-connection-to-imap-push-online-no-rules.md).

## TC 001-12 — Testing a TLS connection rejects an untrusted IMAP certificate

**Use case** — [UC 140 — Test an IMAP connection](../../1_features/uc-140-test-imap-connection.md#the-test-fails).

**Fixture** — [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#connection-security), online with a certificate for its address that the service does not trust. The credentials are valid for the mailbox.

**Input variants** — Implicit TLS or STARTTLS.

1. Open **Add connection**, enter the fixture settings and select **Test connection**. The editor reports that it could not establish trusted TLS.
2. Verify that the IMAP server received the attempt and the TLS negotiation ended before a session authenticated. For STARTTLS, the server receives the upgrade request. Check the connection history for the whole test attempt to verify that it received no login attempt.
3. Use browser **Back** and verify [State 001 — No saved connections](state-001-no-saved-connections.md).

## TC 001-13 — Testing with STARTTLS reports a connection closed at the greeting

**Use case** — [UC 140 — Test an IMAP connection](../../1_features/uc-140-test-imap-connection.md#the-test-fails).

**Fixture** — [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#connection-security), online with STARTTLS configured and an IMAP `BYE` greeting that immediately closes the connection.

1. Open **Add connection**, enter the fixture settings and select **Test connection**. Verify the editor reports that the connection to the IMAP server was interrupted.
2. Verify the fixture sent the refusal greeting and closed that connection before a STARTTLS request or login attempt. Use browser **Back** and verify [State 001 — No saved connections](state-001-no-saved-connections.md).

## TC 001-14 — A pending rule run does not act on mail in a replacement account

**Use case** — [UC 200 — Apply to existing inbox mail on save](../../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save) · [UC 220](../../1_features/uc-220-edit-filtering-rule.md) · [UC 130](../../1_features/uc-130-edit-imap-connection.md).

**Fixtures** — Two independent [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) accounts on different server ports reuse the same username and IMAP UID validity. Each has its own password and mailbox. Their fresh inboxes give the first delivered messages the same mailbox-local UID. [AI_DECIDER](../../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) controls the receipt answers.

1. Add the first account and verify **Connected**. Save **Read invoices** to mark messages read when their subject contains `invoice`. Deliver the first account an unread invoice and verify it becomes read in its inbox.
2. Edit this rule to ask “Is this a receipt?” with an 80% minimum yes confidence, move matches to Work/Receipts and mark them as read. Save with **Apply to previously processed mail still in the inbox** selected. Verify the save confirmation. Have the provider hold the invoice's reply and verify that this run is waiting for it.
3. Restore **Read invoices** with the opt-in unchecked and verify the save. To the replacement account, deliver an unrelated unread order first, followed by an unread invoice. Have the provider answer yes if it receives the old receipt question about the order.
4. Edit the saved connection to use the replacement account's settings. Verify the update and that the one saved connection is **Connected** to the replacement account. Verify that its invoice becomes read in its inbox.
5. Edit **Read invoices** to also move invoices to Work/Receipts and save with the opt-in selected. Verify the save and that the replacement account's invoice moves there read. Verify that the unrelated order remains unread in its inbox. The resulting settings meet [State 015](../connected/state-015-active-connection-to-imap-push-online-one-move-and-mark-as-read-rule.md).

## TC 001-15 — Testing rejects a server that advertises IDLE but refuses it

**Use case** — [UC 140 — Test an IMAP connection](../../1_features/uc-140-test-imap-connection.md#the-test-fails).

**Fixtures** — Two online [IMAP_PUSH](../../8_tooling/e2e/fixtures/imap/spec.md#imap_push) instances. The first advertises IDLE but refuses the command. The second accepts it.

1. Open **Add connection**, fill in the first mailbox's settings and select **Test connection**. Verify the editor shows the new-mail notification error specified in UC 140. The first fixture observes a successful login followed by the IDLE refusal and session closure, with no inbox watcher established.
2. Change the unsaved draft to use the second mailbox and retest. Verify the editor reports success. Return to the overview without saving and verify [State 001 — No saved connections](state-001-no-saved-connections.md).
