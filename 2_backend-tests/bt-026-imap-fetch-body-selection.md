# BT 026 — An extra FETCH section leaves the requested message bytes intact

**Requirement** — [IMAP message reads](../4_technical-tweaks/backend.md#imap-message-reads).

1. Select INBOX and request the full message for UID 9. Have the scripted peer return its complete BODY and flags, followed by a header-only BODY section for the same UID before command completion.
2. Verify that the returned bytes contain exactly the requested complete message.
