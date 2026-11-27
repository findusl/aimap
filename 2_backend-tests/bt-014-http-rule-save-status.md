# BT 014 — A queued rule save is readable until it completes

[OpenAPI queued saves](../3_openapi/openapi.yaml#L217) · [UC 150 inbox catch-up](../1_features/uc-150-start-or-stop-imap-connection.md#mail-already-in-the-inbox) · [UC 220](../1_features/uc-220-edit-filtering-rule.md)

Save an AI rule to a connection with a live mailbox. Stop it and deliver a distinguishable invoice. Start it and have the external decision provider hold its answer for the invoice.

1. Once the provider records the held request, submit an edited rule during inbox catch-up. Verify HTTP 202 with a Location for the save status.
2. Read Location while the reply is still held. Verify HTTP 200 with `{"status":"queued"}`. Read the rules list and verify it still contains the original rule.
3. Release the provider reply. Verify the same status resource eventually reports the completed save and includes the edited rule. Read the rules list and verify it contains that edited rule.

[Executable test](../5_backend/tests/test_http_lifecycle.py)
