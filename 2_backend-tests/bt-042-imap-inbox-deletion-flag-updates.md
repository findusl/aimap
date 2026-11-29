# BT 042 — Sequence-only deletion updates affect the live inbox scan

**Requirement** — [UC 009 — The email is marked for deletion](../1_features/uc-009-sort-incoming-email.md#the-email-is-marked-for-deletion) · [IMAP message reads](../4_technical-tweaks/backend.md#imap-message-reads).

Use a scripted IMAP peer with a selected INBOX and an active notification session. Report three messages with distinct UIDs in sequence order. Give the first an initial deletion flag, give the second ordinary flags, and give the third a deletion flag.

1. After sending the initial UID-and-flags rows, and before completing the scan, send a flag update with only the second message's sequence number and the deletion flag set.
2. After completing the scan and before acknowledging IDLE, send a flag update with only the third message's sequence number and the deletion flag cleared. The live snapshot contains only the third UID. The first and second UIDs are ineligible for arrival history and rule input reads.
3. While IDLE, report that the first message was expunged, then mark the original third message for deletion by its new sequence number, again without sending a UID. The watcher identifies the third UID as marked and can interrupt its pending evaluation. The original second UID stays marked.
