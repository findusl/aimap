# BT 059 — Advance past inbox messages no longer eligible for reprocessing

**Requirements** — [UC 009 — The email is marked for deletion](../1_features/uc-009-sort-incoming-email.md#the-email-is-marked-for-deletion) · [UC 170 — Preview sorting on an IMAP connection](../1_features/uc-170-preview-connection-sorting.md#business-rules).

Start with a pending enforcement pass for an invoice evaluated in dry run. Let the notification session stay connected while the server accepts no additional sessions.

1. Have the server report a new inbox UIDVALIDITY and reuse the invoice's UID for a different message. Verify reprocessing skips the stale invoice and advances without opening a command session.
2. Repeat with unchanged UIDVALIDITY. The latest scanned inbox includes the invoice, and the notification session reports its deletion flag after that scan. Verify reprocessing skips it and advances without opening a command session.
