# BT 015 — An AI decision failure preserves the live mailbox connection

[UC 009 sorting errors](../1_features/uc-009-sort-incoming-email.md#sorting-errors) · [UC 150 loss of mailbox contact](../1_features/uc-150-start-or-stop-imap-connection.md#an-active-connection-loses-contact-with-its-server) · [OpenAPI listConnections](../3_openapi/openapi.yaml#L12)

Start with a saved, connected mailbox and a rule that marks invoices read when the external provider answers yes. Keep the IMAP mailbox available.

1. Deliver two distinguishable unread invoices in order. Have the decision provider explicitly refuse to answer for the first and answer yes for the second.
2. Observe public connection status until the second invoice becomes read. Verify the first stays unread, the provider observed one question for each invoice, and the connection stayed connected. The mailbox fixture still sees the original session watching its inbox.

[Executable test](../5_backend/tests/test_http_lifecycle.py)
