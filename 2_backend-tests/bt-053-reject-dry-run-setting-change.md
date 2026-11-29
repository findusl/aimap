# BT 053 — Keep the dry-run setting and previewed mail after a failed save

**Requirements** — [UC 170 — The service cannot save the request](../1_features/uc-170-preview-connection-sorting.md#the-service-cannot-save-the-request) · [OpenAPI](../3_openapi/openapi.yaml).

**Starting state** — Save an active connection and a rule to mark invoices read. Verify dry run starts off. The API rejects reprocessing while it is off and rejects a mode setting with a non-boolean value.

1. Enable dry run and deliver an unread invoice. Verify its preview appears in history and it stays unread in the inbox.
2. Inject a storage failure when updating the dry-run setting. Request to turn it off. Verify the response explains the failed request and the saved mode is still on.
3. Deliver a second identified unread invoice. Verify it also gains a preview and that both stay unread in the inbox.
4. Remove the failure and retry turning dry run off. Verify both invoices become read in the inbox and each history includes its earlier preview and one performed action.
