# BT 050 — Keep the outcome of a confirmed read when its flag changes later

**Requirement** — [UC 160 action attribution](../1_features/uc-160-view-connection-action-history.md#business-rules).

An identified unread message still has the same UID in INBOX. Have the scripted peer return that UID with the read flag set when AIMAP requests the flag change, and complete the command successfully. Another client clears the read flag after that completion. Any subsequent flag request would show the message unread.

Verify that AIMAP reports the confirmed mark-as-read action as performed.
