ALTER TABLE connections ADD COLUMN catchup_uid_validity INTEGER
    CHECK (catchup_uid_validity BETWEEN 1 AND 4294967295);
ALTER TABLE connections ADD COLUMN catchup_through_uid INTEGER
    CHECK (catchup_through_uid BETWEEN 0 AND 4294967295);
ALTER TABLE connections ADD COLUMN mailbox_revision INTEGER NOT NULL DEFAULT 0
    CHECK (mailbox_revision >= 0);

CREATE TABLE processing_history_aliases (
    connection_id TEXT NOT NULL,
    mailbox TEXT NOT NULL,
    uid_validity INTEGER NOT NULL CHECK (uid_validity BETWEEN 1 AND 4294967295),
    uid INTEGER NOT NULL CHECK (uid BETWEEN 1 AND 4294967295),
    original_uid_validity INTEGER NOT NULL,
    original_uid INTEGER NOT NULL,
    PRIMARY KEY (connection_id, mailbox, uid_validity, uid),
    FOREIGN KEY (connection_id, mailbox, original_uid_validity, original_uid)
        REFERENCES processing_history(connection_id, mailbox, uid_validity, uid) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

CREATE INDEX processing_history_original
    ON processing_history_aliases(connection_id, mailbox, original_uid_validity, original_uid);
