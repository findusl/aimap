---
name: implement-end-to-end-tests
description: Implement an existing AIMAP Markdown test case as an executable black-box browser test and identify the interface details needed to run it.
---

# Implement an end-to-end test

Start with the requested `TC SSS-CC` in the [test specifications](../../../2_end-to-end-tests/AGENTS.md). Read its starting state, steps, variants, destination, and linked use cases. Use the Markdown case ID in the runner’s test name and results. Give each input variant a readable name under the same ID. Exercise an optional step both ways from an equivalent starting state.

## Write the test from the contract

Walk through the **whole case** as a test writer. For each step, identify how a user reaches the action, how the test distinguishes the intended control or message, and what observation establishes the result. Implement those steps and the destination assertions, including ones beyond the first missing feature.

- Drive AIMAP through its browser interface. Use the roles, labels, and scoping described by the [web interface contract](../../../3_web_interface/ui-contract.md). For two connections, find the intended entry by its distinguishing data, then operate its toggle. Use a stable test identifier when a user-facing locator is insufficient and the contract specifies it. Avoid incidental DOM structure and exact copy where wording is flexible.
- If a step requires guessing, identify what is missing. For a known behavior, add the smallest interface detail that makes the action or outcome observable. If the expected behavior itself is undecided, surface the question against the owning use case. Keep backend routes, database reads, and mocked AIMAP responses out of browser E2E tests.
- Establish the starting state in an isolated environment, using earlier specified transitions as needed. Use the external [IMAP](../../../2_end-to-end-tests/imap-fixtures.md) and [AI](../../../2_end-to-end-tests/ai-fixtures.md) fixtures for the events and observations they own. Wait for the specified observable outcome. A runner timeout is a diagnostic limit unless the use case defines a timing requirement.

## Run the case

Run the case and its variants against the target application using the project’s browser test runner. Report the case ID and results. If a run stops early, identify the first unmet expectation and which steps still need verification.
