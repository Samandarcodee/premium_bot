const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, '..', 'data.db'));

db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  last_name TEXT,
  inviter_id INTEGER,
  joined_channel INTEGER DEFAULT 0,
  is_premium INTEGER DEFAULT 0,
  stars INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  inviter_id INTEGER NOT NULL,
  counted INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_referrals_unique ON referrals(user_id);

CREATE TABLE IF NOT EXISTS bonus_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  bonus_key TEXT NOT NULL,
  claimed_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, bonus_key)
);
`);

const upsertUser = db.prepare(`
INSERT INTO users (id, username, first_name, last_name)
VALUES (@id, @username, @first_name, @last_name)
ON CONFLICT(id) DO UPDATE SET
  username=excluded.username,
  first_name=excluded.first_name,
  last_name=excluded.last_name,
  updated_at=datetime('now')
`);

const getUser = db.prepare(`SELECT * FROM users WHERE id = ?`);
const markJoinedChannel = db.prepare(`UPDATE users SET joined_channel = 1, updated_at=datetime('now') WHERE id = ?`);
const setUserInviter = db.prepare(`UPDATE users SET inviter_id = ? WHERE id = ? AND inviter_id IS NULL`);
const setPremium = db.prepare(`UPDATE users SET is_premium = 1, updated_at=datetime('now') WHERE id = ?`);
const addStars = db.prepare(`UPDATE users SET stars = stars + ?, updated_at=datetime('now') WHERE id = ?`);

const insertReferralIfNotExists = db.prepare(`
INSERT OR IGNORE INTO referrals (user_id, inviter_id, counted)
VALUES (?, ?, 0)
`);

const markReferralCounted = db.prepare(`UPDATE referrals SET counted = 1 WHERE user_id = ?`);
const getReferral = db.prepare(`SELECT * FROM referrals WHERE user_id = ?`);
const getUserPoints = db.prepare(`SELECT COUNT(*) AS points FROM referrals WHERE inviter_id = ? AND counted = 1`);
const getInvitedUsersCount = db.prepare(`SELECT COUNT(*) AS total FROM referrals WHERE inviter_id = ?`);

const hasClaimedBonus = db.prepare(`SELECT 1 FROM bonus_claims WHERE user_id = ? AND bonus_key = ? LIMIT 1`);
const claimBonus = db.prepare(`INSERT INTO bonus_claims (user_id, bonus_key) VALUES (?, ?)`);

module.exports = {
  db,
  upsertUser,
  getUser,
  setUserInviter,
  markJoinedChannel,
  setPremium,
  addStars,
  insertReferralIfNotExists,
  markReferralCounted,
  getReferral,
  getUserPoints,
  getInvitedUsersCount,
  hasClaimedBonus,
  claimBonus,
};


