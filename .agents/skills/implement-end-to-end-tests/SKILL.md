---
name: implement-end-to-end-tests
description: Implement an existing AIMAP Markdown test case as an executable black-box browser test and identify the interface details needed to run it.
---

# Implement an end-to-end test

Start with the requested `TC SSS-CC` in the [test specifications](../../../2_end-to-end-tests/AGENTS.md). Read its starting state, steps, variants, destination, and linked use cases. Use the Markdown case ID in the runner’s test name and results. Give each input variant a readable name under the same ID. Exercise an optional step both ways from an equivalent starting state.

## Write the test from the contract

Walk through the **whole case** as a test writer. For each step, identify how a user reaches the action, how the test distinguishes the intended control or message, and what observation establishes the result. Implement those steps and the destination assertions, including ones beyond the first missing feature.

- Drive AIMAP through the browser. For controls, use the documented role and accessible name. Scope repeated controls to their owner, such as a connection’s toggle to its saved connection. When the case specifies a default, assert the value of the untouched control before any helper fills or clears it.
- If a step requires guessing how to interact or observe, add the smallest detail needed to the [web interface contract](../../../3_web_interface/ui-contract.md). For flexible notice text, identify the notice by its purpose and check it has visible text. Use a documented test ID when user-facing locators are insufficient. Verify the actual result separately when observable. Before asserting absence, establish that the surrounding view is mounted. Use a scope that covers every view where the element could appear during the step.
- Implement each case against the live starting state supplied by the [test chain](../../../8_tooling/e2e/test-chains.md). Verify a clean deployment at the start of the chain. A new browser context isolates browser storage only. Use the external [IMAP](../../../8_tooling/e2e/fixtures/imap/spec.md) and [AI](../../../8_tooling/e2e/fixtures/ai/spec.md) fixtures for the events and observations they own. Keep AIMAP backend routes, database reads and mocked application responses out of these tests.
- Build external responses from the service contract. When similar fields carry different meanings, choose valid values that make reading the wrong field change the outcome, such as an overall score and an option’s probability on opposite sides of a threshold.
- Poll for the complete mailbox destination, allowing intermediate copies or flags to settle. Check mail that should stay unchanged after observing the expected change.
- Measure specified timing from the use case’s trigger. Treat the runner timeout as a separate diagnostic limit. For a bounded absence assertion, monitor for the forbidden event throughout the specified interval or inspect a fixture counter or event history that covers it. Pass the assertion only after the interval has elapsed without the event.
- If a case depends on earlier processing, identify what distinguishes “finished” from “still waiting”. Does the specification guarantee that the action used to confirm completion is available in this state? When order matters, a fixture can hold an operation pending while the test observes the intermediate state, then release it to verify completion. Report the gap if the required distinction is unobservable. Refer undecided behavior to the owning use case before making it a binding assertion.

## Run the case

Run the case and its variants against the target application using the project’s browser test runner. Report the case ID and results. If a run stops early, identify the first unmet expectation and which steps still need verification. A focused browser probe against representative accessible markup can catch invalid or ambiguous locators in those unreached steps.
