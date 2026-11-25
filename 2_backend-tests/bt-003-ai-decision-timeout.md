# BT 003 — Time out an unfinished AI decision

**Requirements** — [Decision request timeout](../4_technical-tweaks/ai-decision-service.md#request-timeout) and [UC 009 — The AI cannot answer a required question](../1_features/uc-009-sort-incoming-email.md#the-ai-cannot-answer-a-required-question).

**Starting state** — Run the backend with a short `AIMAP_DECIDER_TIMEOUT_MS` and a fresh database. Connect to an online [IMAP_PUSH](../8_tooling/e2e/fixtures/imap/spec.md#imap_push) fixture with [AI_DECIDER](../8_tooling/e2e/fixtures/ai/spec.md#ai_decider) configured. In order, save a continuing rule that moves matching mail and a rule that marks it read after an AI decision.

1. Deliver an unread inbox message that matches the move rule. Hold its AI reply beyond the deadline. Verify the provider observes one request, AIMAP records a failed outcome, and the message stays unread in the inbox.
2. Arrange successful replies for the original message and a fresh matching arrival. Deliver the new message. Verify that it moves to the chosen folder and becomes read, and the original message stays unread in the inbox without another request.
