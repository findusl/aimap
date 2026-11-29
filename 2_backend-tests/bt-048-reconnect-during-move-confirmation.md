# BT 048 — Reconnect when the command session drops during move confirmation

**Requirements** — [UC 150 — An active connection loses contact](../1_features/uc-150-start-or-stop-imap-connection.md#an-active-connection-loses-contact-with-its-server) · [UC 160 — Action outcomes](../1_features/uc-160-view-connection-action-history.md#business-rules).

1. Connect through [IMAP_COMMAND_RELAY](../8_tooling/e2e/fixtures/imap/spec.md#imap_command_relay) with a subject rule that moves invoices to Archive. Deliver an invoice and verify it moves, establishing a command session alongside the notification session.
2. Have the relay decline new connections and disconnect the existing command session if it selects Archive. Have another client move a second invoice to Archive when AIMAP's UID MOVE arrives. Verify the fixture sees the selection attempt, the only copy remains unread in Archive, and the connection shows `reconnecting`.
3. Verify the second invoice's requested move is recorded as **Failed** because AIMAP could not confirm it. Allow connections again and verify a third invoice is filed.
4. Repeat with a later AI rule holding evaluation of the second invoice. Move it as another client while the answer is pending, then release the reply. Cut the same command session at Archive selection. Verify `reconnecting`, a **Skipped** move with the message leaving INBOX as the reason, and subsequent sorting after reconnection.
5. Repeat with the Archive selection reply held. Close the notification session, wait for `reconnecting`, then release the selection reply. Verify the move remains **Skipped**, with the loss of contact as the reason, even though the destination can now be read.
