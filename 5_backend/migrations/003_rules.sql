ALTER TABLE connections ADD COLUMN rule_save_barrier INTEGER NOT NULL DEFAULT 0
    CHECK (rule_save_barrier IN (0, 1));

CREATE TABLE rules (
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    id TEXT NOT NULL CHECK (length(id) > 0),
    position INTEGER NOT NULL CHECK (position > 0),
    filter TEXT NOT NULL CHECK (json_valid(filter)),
    PRIMARY KEY (connection_id, id),
    UNIQUE (connection_id, position)
) STRICT, WITHOUT ROWID;

CREATE TABLE rule_saves (
    sequence INTEGER PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    id TEXT NOT NULL CHECK (length(id) > 0),
    submission TEXT CHECK (json_valid(submission)),
    result TEXT CHECK (json_valid(result)),
    CHECK ((submission IS NULL) != (result IS NULL)),
    UNIQUE (connection_id, id)
) STRICT;

CREATE INDEX queued_rule_saves ON rule_saves (connection_id, sequence) WHERE submission IS NOT NULL;

CREATE TABLE rule_replays (
    sequence INTEGER PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    filter TEXT NOT NULL CHECK (json_valid(filter)),
    uid_validity INTEGER NOT NULL CHECK (uid_validity BETWEEN 1 AND 4294967295)
) STRICT;

CREATE INDEX connection_rule_replays ON rule_replays (connection_id, sequence);

CREATE TABLE rule_replay_messages (
    replay_sequence INTEGER NOT NULL REFERENCES rule_replays(sequence) ON DELETE CASCADE,
    uid INTEGER NOT NULL CHECK (uid BETWEEN 1 AND 4294967295),
    PRIMARY KEY (replay_sequence, uid)
) STRICT, WITHOUT ROWID;
