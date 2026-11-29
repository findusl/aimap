CREATE TABLE action_history (
    sequence INTEGER PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    rule_title TEXT NOT NULL,
    subject TEXT,
    sender_address TEXT,
    destination_folder TEXT,
    outcome TEXT NOT NULL CHECK (outcome IN ('performed', 'alreadyDone', 'failed', 'skipped')),
    determined_at INTEGER NOT NULL,
    reason TEXT,
    CHECK (outcome != 'skipped' OR reason IS NOT NULL)
);

CREATE INDEX action_history_by_connection
    ON action_history (connection_id, determined_at DESC, sequence DESC);

CREATE TABLE pending_sorting_outcomes (
    sequence INTEGER PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    details TEXT NOT NULL
);

CREATE INDEX pending_sorting_outcomes_by_connection
    ON pending_sorting_outcomes (connection_id, sequence);
