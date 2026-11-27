# BT 006 — Resume evaluation after an IMAP read is interrupted

**Requirements** — [UC 150 — Mail already in the inbox](../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox) and [UC 200 — Apply to existing inbox mail on save](../1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save).

**Starting state** — Use an active connection to [IMAP_PUSH](../8_tooling/e2e/fixtures/imap/spec.md#imap_push) through [IMAP_COMMAND_RELAY](../8_tooling/e2e/fixtures/imap/spec.md#imap_command_relay) and a rule that marks an invoice as read. Run once with a fresh invoice arriving under the saved rule. Run again with an invoice already recorded as processed before the rule is saved with the option to apply it to existing inbox mail.

1. Drop the service's first connection that tries to read the identified invoice's headers for rule evaluation. Leave the notification connection and the mailbox available.
2. Verify evaluation resumes on a new connection. The invoice stays in the inbox and becomes read. Its processing history has a single processed outcome.
