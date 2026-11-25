# Backend test specifications

Prefer black-box [end-to-end tests](../2_end-to-end-tests/AGENTS.md) through the web frontend and external fixtures for user-observable behavior. Supplement them with focused backend tests when a fault cannot be reliably induced or an outcome cannot be reliably observed through those interfaces.

Give each case a stable `BT` ID and one Markdown file. Link the owning requirement and describe the starting state, inputs, any injected fault and when to remove it, and the outcomes to verify. Link the executable test back to its case.

Executable tests can use backend interfaces, fixtures, and direct access to test storage to inject faults or observe outcomes. Keep private storage details such as table and column names and SQL in the executable test.
