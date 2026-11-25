---
name: create-end-to-end-fixtures
description: Specify, create, or change an external service fixture used by AIMAP end-to-end tests.
---

# Create an end-to-end fixture

Every fixture needs a written specification before implementation. Keep each service’s reusable behavior in `8_tooling/e2e/fixtures/<service>/spec.md`, alongside its implementation. See the [IMAP](../../../8_tooling/e2e/fixtures/imap/spec.md) and [AI](../../../8_tooling/e2e/fixtures/ai/spec.md) specifications. Give fixtures stable, descriptive uppercase IDs. Reuse an existing ID when the new behavior is a setting of the same service.

Start with the use case or requested interaction with the external service. Read any existing cases that exercise it. Describe what a test can arrange, what the service actually receives or does, and what the test can observe. For a simulated failure, say what evidence distinguishes it from success. Link the service contract when it defines the exchange.

Try a plausible mistake against the specification. Could AIMAP omit a step or send the wrong input and still get the expected response? Choose observations that tell those paths apart. For a response that depends on message content, distinguish the data that identifies the message from the content that determines the answer.

Keep AIMAP's expected behavior in its use case and case-specific inputs and outcomes in the test case. Keep library choices and helper calls in the fixture implementation. A specification-only request ends with the fixture specification change.
