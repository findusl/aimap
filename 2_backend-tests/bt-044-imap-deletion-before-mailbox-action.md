# BT 044 — A deletion observed during the preflight stops the pending mailbox action

**Requirement** — [UC 009 — The email is marked for deletion](../1_features/uc-009-sort-incoming-email.md#the-email-is-marked-for-deletion).

Use a scripted IMAP command peer with a selected INBOX and an identified unread message. Exercise the same sequence for a mark-as-read action and a move to Archive.

The command peer receives the action's flag check and holds its reply. While it is held, tell the action that the notification session observed the deletion flag on that message. Let the command peer send the older flag response with the message still unmarked. The action is skipped and the command peer receives no write.

Run both actions without a notification update. Have the flag check report the deletion flag in one variant and complete without returning the requested UID in the other. The action is skipped and the command peer receives no write in either variant. [UC 009 — The email was deleted during sorting](../1_features/uc-009-sort-incoming-email.md#the-email-was-deleted-during-sorting)
