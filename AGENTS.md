# Specification as source

Use the written specification as the source of truth. AI agents implement the specification, and automated tests verify that the application follows it.

Describe the current contract from the perspective of the person who relies on it. Give each requirement one home and use its terms consistently. Keep rationale and change history outside the requirement.

- `1_features/` defines how the system behaves through use cases. Use the [write-use-cases skill](.agents/skills/write-use-cases/SKILL.md) when writing or editing them.
- `2_end-to-end-tests/` holds [end-to-end test specifications](2_end-to-end-tests/AGENTS.md). Define the outcomes to verify for each use case before specifying the interfaces needed to exercise and observe them.
- `2_backend-tests/` holds [backend test specifications](2_backend-tests/AGENTS.md) for behavior best exercised or observed at the backend.
- `3_web_interface/` defines browser views, available actions, observable outcomes, and explicit presentation requirements. Start with the [UI contract](3_web_interface/ui-contract.md).
- [OpenAPI](3_openapi/openapi.yaml) defines the HTTP contract between the frontend and backend.
- `4_technical-tweaks/` defines implementation constraints and adjustments where specified. Its scope is limited to implementation. Feature behavior and interface requirements are governed by their respective specifications.
- [External test fixtures](8_tooling/e2e/fixtures/) live under tooling. Each fixture keeps its specification beside its implementation. Use the [fixture-authoring skill](.agents/skills/create-end-to-end-fixtures/SKILL.md) when creating or changing one.

When intended behavior or an interface requirement changes, or its specification is missing or ambiguous, update the relevant specification before changing the implementation. When the implementation diverges from a clear specification, fix the implementation and add regression coverage where needed.

Use the [implement-feature skill](.agents/skills/implement-feature/SKILL.md) when implementing a specified feature or fix.

Use automated acceptance tests to verify specified behavior across normal workflows, edge cases, and failures. Use realistic mailbox scenarios for behavior that depends on the IMAP server or other mail clients.
