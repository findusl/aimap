# BT 041 — Send the readable body as decision evidence

[AI email content](../4_technical-tweaks/ai-decision-service.md) · [UC 009](../1_features/uc-009-sort-incoming-email.md) · [AI_DECIDER](../8_tooling/e2e/fixtures/ai/spec.md#ai_decider)

Start with an active connection to a disposable IMAP mailbox. Save a rule to mark a message read when the decision provider says it is a receipt.

1. Deliver one unread message with a neutral identifier in the subject and the payment confirmation only in the readable body. Arrange a yes answer from the provider only when the question arrives with the subject identifier and the body passage.
2. Verify that the provider recognized the supplied message and passage, answered successfully, and received the question once. Verify that the rule marked that message read in the inbox.

[Executable test](../5_backend/tests/test_ai_readable_body.py)
