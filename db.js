const Database = require('better-sqlite3');
const db = new Database('lives.db');

db.exec(`
  CREATE TABLE IF NOT EXISTS lives (
    room_id TEXT PRIMARY KEY,
    username TEXT,
    title TEXT,
    viewer_count INTEGER DEFAULT 0,
    has_chest INTEGER DEFAULT 0,
    chest_coins INTEGER DEFAULT 0,
    chest_slots INTEGER DEFAULT 0,
    chest_opened_at INTEGER,
    live_url TEXT,
    last_seen INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_order ON lives(has_chest DESC, viewer_count ASC);
`);

module.exports = db;
