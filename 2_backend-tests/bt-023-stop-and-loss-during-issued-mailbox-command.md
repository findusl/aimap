# BT 023 — Report connection changes while an issued mailbox command is pending

**Requirements** — [UC 150 — Stop](../1_features/uc-150-start-or-stop-imap-connection.md#business-rules) and [UC 150 — An active connection loses contact](../1_features/uc-150-start-or-stop-imap-connection.md#an-active-connection-loses-contact-with-its-server).

**Starting state** — An active connection to [IMAP_PUSH](../8_tooling/e2e/fixtures/imap/spec.md#imap_push) uses a rule that marks invoices read. Its traffic goes through the [IMAP_COMMAND_RELAY](../8_tooling/e2e/fixtures/imap/spec.md#imap_command_relay).

1. Deliver an unread invoice and hold the reply to the command that marks the message read. Verify independently that the mailbox applied the command, while the service is still waiting for the reply.
2. In the Stop variant, send a Stop request. If Stop returns while the reply is held, verify that AIMAP has closed the command session. Release the reply and verify the completed Stop reports `notConnected`, both sessions are closed and the invoice is still read. Start the connection again and verify it handles a new invoice.
3. In the watch loss variant, close the notification session and keep new connection attempts from succeeding. Verify AIMAP reports `reconnecting` while the reply is held. Release the reply and allow new sessions. Verify AIMAP reports `connected`, is watching for notifications and handles a new invoice without a manual Start.
