# BT 058 — Skip an action when its source becomes unavailable during a preview

**Requirement** — [UC 170 — Preview sorting on an IMAP connection](../1_features/uc-170-preview-connection-sorting.md#business-rules) · [UC 009 — The email is marked for deletion](../1_features/uc-009-sort-incoming-email.md#the-email-is-marked-for-deletion).

Use a scripted command session. During a dry run, let an unread invoice match a text rule that proposes marking it read. On subsequent flag checks, omit the source message in one exchange and report its deletion flag in another. Deliver no separate notification of either change.

Verify that each exchange records **Mark as read** as **Skipped** with the matching reason. The command session receives no sorting write.
