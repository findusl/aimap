# To do

- [x] Implement the [IMAP fixtures](8_tooling/e2e/fixtures/imap/spec.md) in the [browser test tooling](8_tooling/e2e/fixtures/imap/).
- [x] Implement [AI_DECIDER](8_tooling/e2e/fixtures/ai/spec.md) for repeatable answers, pending decisions and provider failures in the rule tests.
- [ ] Once the monitoring interface is specified, verify its error records for [AI decision failures](1_features/uc-009-sort-incoming-email.md#the-ai-cannot-answer-a-required-question) and [mailbox action failures](1_features/uc-009-sort-incoming-email.md#an-action-fails).

## User access

- [ ] After the first working version, add OpenID Connect (OIDC) sign-in and restrict each user to their own connections, rules and processing history.

A single operator behind a reverse proxy with forward authentication is an option for the first deployment.
