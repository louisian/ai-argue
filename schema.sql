-- User-run only. Room metadata and each immutable event/comment use separate keys.
CREATE TABLE IF NOT EXISTS records (
 key TEXT PRIMARY KEY COLLATE BINARY,
 value TEXT NOT NULL CHECK(json_valid(value)),
 op TEXT NOT NULL
) WITHOUT ROWID;
