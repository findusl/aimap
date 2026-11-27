# BT 013 — Start recovers after a failed start-state write

[OpenAPI start operation](../3_openapi/openapi.yaml#L73) · [UC 150](../1_features/uc-150-start-or-stop-imap-connection.md)

Save a connection to a disposable IMAP mailbox and stop it. Make the connection's next transition to the connected state fail at the storage boundary. Leave the mailbox service available.

1. Submit Start. Verify that the attempt ends without a connected response. Wait for the mailbox fixture to observe the failed attempt's session close, then verify that no inbox watcher remains.
2. Restore normal storage writes and submit Start for the same connection. Verify HTTP 200 with connected status, a new watched inbox session, and the same saved connection in the public list.

[Executable test](../5_backend/tests/test_http_lifecycle.py)
