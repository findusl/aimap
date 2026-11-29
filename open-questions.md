# Open questions

## What should an opted-in rule save show if its mailbox changes during the inbox check?

[UC 200](1_features/uc-200-create-filtering-rule.md#apply-to-existing-inbox-mail-on-save) scopes the saved run to the inbox that was checked. A change to a different mailbox during capture can invalidate that check.

- Report that the inbox check failed and retain the draft so the user can retry on the replacement mailbox.
- Check the replacement inbox again and confirm the save if it succeeds. The user may have submitted the rule with a different account's mail in mind.

Prefer retaining the draft and asking the user to retry. The replacement inbox must never receive actions selected by the old mailbox's capture.

## Where should the connection editor report an unrepresentable credential?

[IMAP SASL PLAIN](4_technical-tweaks/backend.md#imap-sasl-plain-fields) forbids an embedded NUL in the username or password fields. The protocol adapter rejects these values. The credential input contract currently specifies presence and leaves feedback for this input unspecified.

- Reject the value in field validation before Test or Save and show which field needs correcting.
- Keep the existing connection test and start feedback when the selected protocol cannot represent the credential.

Prefer field validation if the same unsupported-character rule applies across the supported authentication mechanisms. An editor change also needs an HTTP validation contract for new and edited credentials.
