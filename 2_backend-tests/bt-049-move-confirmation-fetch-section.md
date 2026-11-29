# BT 049 — Confirm a move using the requested Message-ID header

**Requirements** — [UC 160 action attribution](../1_features/uc-160-view-connection-action-history.md#business-rules) and [IMAP message reads](../4_technical-tweaks/backend.md#imap-message-reads).

The source UID has disappeared during a move without a usable destination mapping. The command session looks for the source message's Message-ID in Archive. Have the scripted peer return a UID with a different Message-ID in the requested header section. In separate runs, add a full BODY section or a header section for both Message-ID and Subject containing the sought Message-ID.

Verify that the response fails to establish that the intended message is in Archive.
