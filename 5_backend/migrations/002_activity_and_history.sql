ALTER TABLE connections ADD COLUMN state TEXT NOT NULL DEFAULT 'stopped'
    CHECK (state IN ('stopped', 'starting', 'failed', 'connected', 'reconnecting'));
ALTER TABLE connections ADD COLUMN start_failure_code TEXT
    CHECK (start_failure_code IN ('noNewMailNotifications', 'unreachable', 'loginFailed', 'other'));
ALTER TABLE connections ADD COLUMN start_failure_message TEXT CHECK (
    (state = 'failed' AND start_failure_code IS NOT NULL AND start_failure_message IS NOT NULL)
    OR (state != 'failed' AND start_failure_code IS NULL AND start_failure_message IS NULL)
);

CREATE TABLE processing_history (
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    mailbox TEXT NOT NULL,
    uid_validity INTEGER NOT NULL CHECK (uid_validity BETWEEN 1 AND 4294967295),
    uid INTEGER NOT NULL CHECK (uid BETWEEN 1 AND 4294967295),
    outcome TEXT NOT NULL CHECK (outcome IN ('processed', 'failed')),
    PRIMARY KEY (connection_id, mailbox, uid_validity, uid)
) STRICT, WITHOUT ROWID;
