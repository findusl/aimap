# BT 012 — HTTP start results follow the same in-flight connection attempt

[OpenAPI connection operations](../3_openapi/openapi.yaml#L12) · [Saved connection response](../3_openapi/openapi.yaml#L294) · [UC 150](../1_features/uc-150-start-or-stop-imap-connection.md#the-connection-cannot-start)

Use an external IMAP peer that can withhold the initial greeting and then send an IMAP refusal. Begin with no saved connections.

1. Submit Create and wait for the peer to accept its IMAP connection. While the greeting is held, list connections and verify HTTP 200 with one entry for the saved connection and no failure reason. Release the refusal. Verify the create response contains the resulting inactive status and known failure reason.
2. Submit an explicit Start for that saved connection and wait for the peer to accept its socket. While the greeting is held, submit a second Start. Release the refusal on the pending attempt. Both requests return HTTP 200 with the same inactive status and known failure reason. The peer observes one connection attempt for the concurrent starts. Read the list and verify it shows the same result.

[Executable test](../5_backend/tests/test_http_lifecycle.py)
