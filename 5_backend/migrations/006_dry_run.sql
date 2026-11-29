ALTER TABLE connections ADD COLUMN dry_run INTEGER NOT NULL DEFAULT 0 CHECK (dry_run IN (0, 1));
ALTER TABLE rule_replays ADD COLUMN dry_run INTEGER NOT NULL DEFAULT 0 CHECK (dry_run IN (0, 1));
ALTER TABLE rule_replay_messages ADD COLUMN preview_started INTEGER NOT NULL DEFAULT 0 CHECK (preview_started IN (0, 1));

CREATE TABLE dry_run_messages (
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    uid_validity INTEGER NOT NULL CHECK (uid_validity BETWEEN 1 AND 4294967295),
    uid INTEGER NOT NULL CHECK (uid BETWEEN 1 AND 4294967295),
    outcome TEXT CHECK (outcome IN ('processed', 'failed')),
    PRIMARY KEY (connection_id, uid_validity, uid)
) STRICT, WITHOUT ROWID;

CREATE TABLE dry_run_passes (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE
) STRICT;

CREATE INDEX connection_dry_run_passes ON dry_run_passes (connection_id, sequence);

CREATE TABLE dry_run_pass_messages (
    pass INTEGER NOT NULL REFERENCES dry_run_passes(sequence) ON DELETE CASCADE,
    uid_validity INTEGER NOT NULL,
    uid INTEGER NOT NULL,
    PRIMARY KEY (pass, uid_validity, uid)
) STRICT, WITHOUT ROWID;

ALTER TABLE action_history RENAME TO prior_action_history;

CREATE TABLE action_history (
    sequence INTEGER PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    rule_title TEXT NOT NULL,
    subject TEXT,
    sender_address TEXT,
    destination_folder TEXT,
    outcome TEXT NOT NULL CHECK (outcome IN ('performed', 'alreadyDone', 'failed', 'skipped', 'wouldPerform')),
    determined_at INTEGER NOT NULL,
    reason TEXT,
    dry_run INTEGER NOT NULL DEFAULT 0 CHECK (dry_run IN (0, 1)),
    CHECK (outcome != 'skipped' OR reason IS NOT NULL),
    CHECK ((dry_run = 1 AND outcome IN ('wouldPerform', 'alreadyDone', 'skipped'))
        OR (dry_run = 0 AND outcome != 'wouldPerform'))
);

INSERT INTO action_history
    (sequence, connection_id, rule_title, subject, sender_address, destination_folder, outcome, determined_at, reason)
    SELECT sequence, connection_id, rule_title, subject, sender_address, destination_folder, outcome, determined_at, reason
    FROM prior_action_history;

DROP TABLE prior_action_history;
CREATE INDEX action_history_by_connection ON action_history (connection_id, determined_at DESC, sequence DESC);
