# BT 028 — A selected UIDVALIDITY change prevents a read recheck on the same session

**Requirement** — [IMAP message reads](../4_technical-tweaks/backend.md#imap-message-reads).

1. Use a scripted peer with INBOX selected at validity 7 and UID 9 unread. While answering the command to mark UID 9 read, report validity 7 and its read flag, then complete the command. Verify that the read action succeeds.
2. Start with another identical session. While answering the read action, report validity 17 and complete the command without flags. The peer can answer a further UID query so it can observe any attempted recheck.
3. Verify the identity failure. Verify that the client issues no further UID command on that session.
