---
name: implement-feature
description: Implement a specified feature or fix and verify the integrated behavior against the written specification.
---

# Implement a feature or fix

1. Identify the owning specifications, relevant test-case IDs, and the command that verifies the integrated behavior through the application's normal entry points.
2. Resolve gaps or ambiguity in the owning specification before changing the implementation. Tie every test change to a specified expectation and its test case. Implement the change and use the [feature verification skill](../verify-feature/SKILL.md) to run the checks in cost order.
3. Before completion, delegate an independent review to a reviewer who did not implement the change. Give them the owning specifications, the diff, and test results. Ask where the implementation diverges from the specification and what plausible defect would still pass the tests.
4. Reproduce reported defects, fix confirmed findings, and add regression coverage where needed. Run the verification command against the final revision.
