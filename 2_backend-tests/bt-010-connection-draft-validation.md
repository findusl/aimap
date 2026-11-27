# BT 010 — Connection drafts enforce the public input contract

[OpenAPI connection input](../3_openapi/openapi.yaml#L376) · [UC 100](../1_features/uc-100-add-imap-server.md#business-rules) · [UC 140](../1_features/uc-140-test-imap-connection.md)

Start with no saved connections and a disposable IMAP mailbox that accepts login.

1. Test a draft with the real mailbox settings. Verify HTTP 200 with a passed test. Submit valid draft-test requests for ports 1 and 65535 and verify that they return test results, as do hostnames with a 63-character DNS label and a legal interior hyphen. The test result can depend on endpoint availability.
2. For both draft testing and saving, try invalid ports including a fractional value, zero and a value above 65535. Try empty username and password values separately with login enabled. Verify HTTP 422 and an issue pointing at the invalid field.
3. Submit otherwise valid test drafts with a 64-character DNS label, a leading hyphen and a trailing hyphen. Verify HTTP 422 with an issue at `/serverAddress` for each.
4. Verify the connection list is still empty.

[Executable test](../5_backend/tests/test_http_drafts.py)
