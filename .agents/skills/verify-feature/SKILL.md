---
name: verify-feature
description: Verify an implemented AIMAP feature from fast checks through browser, visual and incremental backend mutation testing, and investigate gaps against its specification.
---

# Verify a feature

Identify the feature's base revision, use cases and expected acceptance cases. Start with the cheapest checks likely to expose a defect. Resolve failures before spending time on the next stage.

1. **Fast checks.** Run every unit, fixture or tooling test added or changed for the feature, along with existing fast checks for the affected component. Run any required build and lint checks. A test already included in the next suite needs only one execution on the same inputs.
2. **Backend.** Run both the Rust and process-level suites using the [backend test commands](../../../5_backend/README.md#backend-tests). The latter require fresh backend and fixture binaries.
3. **Browser.** Run the specified cases against the real application, then the complete ordinary and scale suites. The [chain runner](../../../8_tooling/e2e/README.md#select-cases-and-record-a-run) accepts ordinary and scale as separate groups or runs both in that order in one invocation. A full pass that includes the feature cases covers them. Check the case report for failures and unexecuted variants in both groups. Keep the seed and trace for replay.
4. **Screenshots.** Run the [visual comparison](../../../8_tooling/e2e/visual-tests.md). Review each changed, new or removed screenshot against the intended change and the interface contract. Accept each intended difference for its scene and viewport from the reviewed committed revision. Keep unresolved screenshots at their approved revisions. After fixes or approvals, compare the full set again.
5. **Mutation testing.** Follow [incremental backend verification](../../../8_tooling/e2e/mutation/README.md#verifying-a-feature). Compare the generated inventory with the Git baseline, run the new and changed candidates through the browser suite, and reconcile the selected IDs. For each survivor or uncovered candidate, identify the observable consequence, what the current tests miss, and whether the specification calls for a check. Add straightforward specified coverage and confirm it against the exact mutant. Record justified equivalence, technical test coverage, open decisions and inconclusive runs with their evidence. When the selection is empty, record that result.

If a mutation executes in one case and its consequence becomes visible in the next state, does an existing case already check that consequence on the same inputs? When the pair needs to run together, specify a [required next case](../../../8_tooling/e2e/test-chains.md#required-next-case). Replay the selected source case with its successor against clean and mutated builds to confirm detection.

If a timed check fails while the machine sleeps or a browser fails to launch, preserve the trace and reproduce the case on an active host. Once the cause is understood, rerun the interrupted stage with its original selection. Label any smaller diagnostic run with the cases it actually exercised.

After a fix or review change, return to the earliest stage its inputs or behavior could affect. Reuse passing evidence for unchanged inputs. Regenerate the inventory after backend source changes and repeat affected mutant checks after test changes. Report the verified revision, suite results, screenshot decisions, mutation evidence and outstanding gaps.
