# End-to-end test specifications

These Markdown files describe how to verify AIMAP’s [use cases](../1_features/) through the web frontend and external services. The starting configuration determines the folder — [no connections](no-connections/), [connected](connected/), [manually stopped](manually-stopped/), [reconnecting](reconnecting/), [start failed](start-failed/), or [multiple connections](multiple-connections/). State IDs are global across these folders. Each state file describes a starting state and the cases that begin there. Follow a case’s destination link to see which cases can run next. External test services are described in the [IMAP fixtures](../8_tooling/e2e/fixtures/imap/spec.md) and [AI fixtures](../8_tooling/e2e/fixtures/ai/spec.md).

Use the [write-end-to-end-tests skill](../.agents/skills/write-end-to-end-tests/SKILL.md) when adding or revising states or cases.

Use the [implement-end-to-end-tests skill](../.agents/skills/implement-end-to-end-tests/SKILL.md) when translating a specified case into an executable browser test.
