# BT 005 — Gate cross-folder moves on native IMAP support

**Requirement** — [IMAP move actions](../4_technical-tweaks/backend.md#imap-move-actions).

## Starting state

The source mailbox has an unread message, a second message flagged for deletion, and a selectable destination folder. The server accepts mailbox lookup and flag updates.

## Cases

1. Have the server advertise IMAP4rev1, IDLE and UIDPLUS without MOVE. Attempt to move the unread message to the destination. Verify the transport reports that UID MOVE is unavailable. The server receives no command to copy, move, change flags, or expunge a message.
2. Retry the case on a fresh session that also advertises IMAP4rev2 without explicit MOVE. Verify the same outcome while the session operates in rev1 compatibility mode.
3. After either failed move, explicitly mark the unread message read using the same session. Verify the command affects only the requested UID and can complete.
4. Repeat the move on fresh sessions that advertise either the MOVE extension or IMAP4rev2 alone. Verify the transport sends a single UID MOVE for the requested message and returns the destination UID and UIDVALIDITY supplied by the server.
