---
name: write-end-to-end-tests
description: Write or revise state-based, black-box end-to-end test specifications in AIMAP's 2_end-to-end-tests/ directory.
---

# Write end-to-end test cases

Start with the [use case](../../../1_features/) that owns the behavior and the existing [state files](../../../2_end-to-end-tests/). Exercise AIMAP through its web frontend. The external IMAP fixture can arrange mail, trigger arrivals or outages, and expose mailbox facts directly. Check effects a user could observe, such as the folder and read status of an identified message. Keep AIMAP backend calls, database access, and internal processing records outside these cases. Selectors, fixture commands, chain planning, and runner configuration belong in test tooling.

Consult the [backend test specifications](../../../2_backend-tests/AGENTS.md) when the browser and external fixtures cannot reliably induce a fault or observe an outcome.

## Define the starting state

Does an existing state already guarantee what the opening steps would establish? Start there when those steps only set up the behavior under test.

Use one Markdown file per starting state. State only the configuration, observable status, fixture facts, and verified history needed to distinguish the starting point. A status can be a precondition. Behavior promised by the use case belongs in the expected result of the case that exercises it. If AIMAP showed this status but failed to perform the behavior, could the test still start and expose the failure? If so, omit that behavior from the starting state.

Choose the [folder](../../../2_end-to-end-tests/AGENTS.md) from the starting connection configuration. A transition may link to a state in another folder. Number states globally starting at `001` and keep their IDs when moving between folders. Use `state-SSS-<description>.md`, with the same three-digit ID as the heading. For example, `# State 006 — Active connection to IMAP_PUSH (offline), no rules` belongs in `reconnecting/state-006-active-connection-to-imap-push-offline-no-rules.md`. Name connection states with the connection status first, then the fixture ID, its availability, and any rule or mailbox facts that distinguish the state.

Link to the fixture’s stable ID in its tooling specification from the state if all its cases share it, or from the individual case that needs it. Refer to fixture defaults for ordinary inputs. When a case tests a value, name its source or supply a concrete input and check the result against it. Give case-specific conditions such as mail already waiting in the inbox. Omit the fixture entry when none is needed. The same fixture can be online or offline.

## Write a test case

Give each case its own Markdown section with a short heading. Name the observable outcome when the action alone leaves the purpose unclear. Include the trigger when it distinguishes the case. Leave fixture details, quantities, and rationale in the body unless they are the point of the test. In `TC SSS-CC`, `SSS` is the starting state and `CC` starts at `01` within that state. Preserve assigned state and case IDs when renaming or reordering.

1. Directly under the heading, link the **Use case** being verified. Add any fixture or starting condition specific to the case.
2. Write numbered steps in execution order. Pair each user action or external event with its expected observation. When a step verifies another use case, link it there.
3. Verify the outcome through the frontend or fixture in the case that exercises it. A later case may rely on a verified outcome when its history matters. Link the destination, including when the case returns to its starting state. Update incoming links when renaming a state file.

When the specification requires two complete cases to run consecutively at least once, declare `**Required next case**: TC SSS-CC` in the source case using the successor's ID. See [required next case](../../../8_tooling/e2e/test-chains.md#required-next-case) for scheduling and variant behavior.

For a timed assertion, link to the owning use case’s timing requirement. For an absence assertion over that interval, identify the forbidden event and an observation that would catch it anywhere in the window.

What plausible bug would still let this test pass?

## Decide when to add an intermediate state

Create a checkpoint only for observable AIMAP behavior that several cases can build on or that different paths should reach. The observation can come from an external service. In [State 024](../../../2_end-to-end-tests/connected/state-024-active-connection-to-imap-push-online-ai-decision-pending.md), the AI fixture has received AIMAP’s question about the message. Merely configuring the fixture to hold its reply is setup.

Fixture-only setup never warrants its own checkpoint, even when several cases use it. Put a one-off arrangement in the case at the point it happens. For example, [TC 037-01](../../../2_end-to-end-tests/connected/state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md#tc-037-01--resume-sorting-and-mark-only-the-new-invoice-as-read) arranges two unread invoices while AIMAP is stopped, then verifies which one AIMAP marks read on resume. When cases share an arrangement, give it a descriptive name in the relevant [IMAP](../../../8_tooling/e2e/fixtures/imap/spec.md) or [AI](../../../8_tooling/e2e/fixtures/ai/spec.md) fixture catalog and link it from each case. Keep any prerequisite AIMAP history in the starting state or in the steps that establish it.

## Describe optional steps and input variants

- Mark an **Optional** action where it occurs in the numbered steps and give its expected feedback there. Run the case from the same starting state once with the action and once without it. Both runs continue with the next step and verify the destination.
- List **Input variants** under one case when they share the steps, expected outcome, and destination. Run each listed input from the starting state. Both kinds of variant share their parent case ID.
- Use separate cases when paths reach different destination states, even if several steps are identical. For examples of both kinds of variant and separate transitions, see [No saved connections](../../../2_end-to-end-tests/no-connections/state-001-no-saved-connections.md).
