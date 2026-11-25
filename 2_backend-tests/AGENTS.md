# Backend test specifications

Use this directory for behavior best verified at the backend, including failures that require controlled fault injection and outcomes that require inspecting persisted data. Use the [end-to-end test specifications](../2_end-to-end-tests/AGENTS.md) for use-case workflows through the web frontend and external services.

Give each case a stable `BT` ID and one Markdown file. Link the owning requirement and describe the starting state, inputs, any injected fault and when to remove it, and the outcomes to verify. Link the executable test back to its case.

Executable tests can use backend interfaces, fixtures, and direct access to test storage to inject faults or observe outcomes. Keep private storage details such as table and column names and SQL in the executable test.
