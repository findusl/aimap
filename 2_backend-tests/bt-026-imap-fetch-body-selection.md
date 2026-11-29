# BT 026 — Read the requested FETCH body only for an eligible message

**Requirements** — [IMAP message reads](../4_technical-tweaks/backend.md#imap-message-reads) and [UC 009 — The email is marked for deletion](../1_features/uc-009-sort-incoming-email.md#the-email-is-marked-for-deletion).

1. Select INBOX and request the full message for UID 9. Have the scripted peer return its complete BODY and flags, followed by a header-only BODY section for the same UID before command completion.
2. Verify that the returned bytes contain exactly the requested complete message.
3. Repeat with the peer returning the `\Deleted` flag alongside the same body and header data. Verify that the read returns no message bytes.
