# BT 031 — Validate the AI endpoint and bound its reply

**Requirements** — [AI endpoint and response size](../4_technical-tweaks/ai-decision-service.md#endpoint-and-response-size).

1. Configure the decision client for a host-bearing HTTP endpoint and an HTTPS endpoint. Verify both configurations are accepted. Provide a host-bearing URL with an unsupported scheme and verify it is rejected as invalid configuration without a provider request.
2. Serve a valid AI reply padded with JSON whitespace to exactly 4,194,304 body bytes. Send it in several chunks and verify the client accepts its decision. Repeat with one additional byte and verify the client reports an unusable response.
